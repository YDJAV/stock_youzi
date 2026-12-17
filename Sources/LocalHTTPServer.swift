import Foundation
import Network

/// 极简本地 HTTP 服务：只做静态文件分发，给 WKWebView 提供一个正常的 http:// origin。
/// 为什么需要它：file:// 页面在 WKWebView 里对 localStorage / 跨域请求支持不稳定，
/// 用 127.0.0.1 起一个静态服务后，页面就是一个普通网页，仓储与接口都按标准规则走。
final class LocalHTTPServer {

    private let root: URL
    private let queue = DispatchQueue(label: "com.kph.lhb.localhttp")
    private var listener: NWListener?
    private var attempts: [(port: UInt16, loopbackOnly: Bool)] = []
    private var onReady: ((UInt16) -> Void)?
    private var onFailure: (() -> Void)?
    private var reported = false

    init(root: URL) {
        self.root = root
    }

    func start(ports: [UInt16],
               onReady: @escaping (UInt16) -> Void,
               onFailure: @escaping () -> Void) {
        self.onReady = onReady
        self.onFailure = onFailure
        var list: [(port: UInt16, loopbackOnly: Bool)] = []
        for p in ports { list.append((port: p, loopbackOnly: true)) }   // 先只绑本机回环
        for p in ports { list.append((port: p, loopbackOnly: false)) }  // 再退化为绑定全部网卡
        self.attempts = list
        tryNext()
    }

    // MARK: - 监听

    private func tryNext() {
        guard !attempts.isEmpty else { reportFailure(); return }
        let item = attempts.removeFirst()
        guard let nwPort = NWEndpoint.Port(rawValue: item.port) else { tryNext(); return }

        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true

        // NWListener(using:on:) 的 on: 参数不接受可选值：
        // 只绑回环时端口写在 requiredLocalEndpoint 里、用单参初始化；绑全部网卡时才用 on:。
        let l: NWListener
        do {
            if item.loopbackOnly {
                params.requiredLocalEndpoint = NWEndpoint.hostPort(host: NWEndpoint.Host("127.0.0.1"),
                                                                   port: nwPort)
                l = try NWListener(using: params)
            } else {
                l = try NWListener(using: params, on: nwPort)
            }
        } catch {
            tryNext()
            return
        }

        var settled = false
        l.stateUpdateHandler = { [weak self] (state: NWListener.State) in
            guard let self = self, !settled else { return }
            switch state {
            case .ready:
                settled = true
                self.listener = l
                self.reported = true
                self.onReady?(item.port)
            case .failed, .cancelled, .waiting:
                // 端口被占用时系统可能给 .waiting 而不是 .failed，一并换下一个端口
                settled = true
                l.stateUpdateHandler = nil
                l.newConnectionHandler = nil
                l.cancel()
                self.tryNext()
            default:
                break
            }
        }
        l.newConnectionHandler = { [weak self] (conn: NWConnection) in
            self?.handle(conn)
        }
        l.start(queue: queue)
    }

    private func reportFailure() {
        guard !reported else { return }
        reported = true
        onFailure?()
    }

    // MARK: - 连接处理

    private func handle(_ conn: NWConnection) {
        conn.stateUpdateHandler = { state in
            if case .failed = state { conn.cancel() }
        }
        conn.start(queue: queue)
        read(conn, buffer: Data())
    }

    private func read(_ conn: NWConnection, buffer: Data) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, isComplete, error in
            guard let self = self else { conn.cancel(); return }
            var buf = buffer
            if let d = data, !d.isEmpty { buf.append(d) }

            if let r = buf.range(of: Data("\r\n\r\n".utf8)) {
                let head = buf.subdata(in: 0..<r.lowerBound)
                self.respond(conn, head: head)
                return
            }
            if isComplete || error != nil || buf.count > 65536 {
                conn.cancel()
                return
            }
            self.read(conn, buffer: buf)
        }
    }

    private func respond(_ conn: NWConnection, head: Data) {
        let text = String(decoding: head, as: UTF8.self)
        let lines = text.components(separatedBy: "\r\n")
        let requestLine = lines.isEmpty ? "" : lines[0]
        let parts = requestLine.components(separatedBy: " ")
        let method = parts.isEmpty ? "GET" : parts[0]
        var target = parts.count > 1 ? parts[1] : "/"

        if let q = target.firstIndex(of: "?") {
            target = String(target[target.startIndex..<q])
        }
        if let decoded = target.removingPercentEncoding { target = decoded }
        if target.isEmpty || target == "/" { target = "/index.html" }

        if target == "/status" {
            let body = Data("{\"mode\":\"ios-direct\",\"version\":\"1.0\"}".utf8)
            send(conn, status: 200, reason: "OK", mime: "application/json; charset=utf-8", body: body)
            return
        }

        guard method == "GET" || method == "HEAD" else {
            send(conn, status: 405, reason: "Method Not Allowed", mime: "text/plain", body: Data("405".utf8))
            return
        }
        guard !target.contains("..") else {
            send(conn, status: 403, reason: "Forbidden", mime: "text/plain", body: Data("403".utf8))
            return
        }

        let rel = target.hasPrefix("/") ? String(target.dropFirst()) : target
        let file = root.appendingPathComponent(rel)
        guard FileManager.default.fileExists(atPath: file.path),
              let body = try? Data(contentsOf: file) else {
            send(conn, status: 404, reason: "Not Found", mime: "text/plain", body: Data("404".utf8))
            return
        }
        send(conn, status: 200, reason: "OK", mime: mimeType(for: file.pathExtension), body: body)
    }

    private func send(_ conn: NWConnection, status: Int, reason: String, mime: String, body: Data) {
        var header = "HTTP/1.1 \(status) \(reason)\r\n"
        header += "Content-Type: \(mime)\r\n"
        header += "Content-Length: \(body.count)\r\n"
        header += "Access-Control-Allow-Origin: *\r\n"
        header += "Cache-Control: no-cache, no-store\r\n"
        header += "Connection: close\r\n\r\n"

        var out = Data(header.utf8)
        out.append(body)

        conn.send(content: out, completion: .contentProcessed { _ in
            conn.cancel()
        })
    }

    private func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js":          return "application/javascript; charset=utf-8"
        case "css":         return "text/css; charset=utf-8"
        case "json":        return "application/json; charset=utf-8"
        case "png":         return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "svg":         return "image/svg+xml"
        case "ico":         return "image/x-icon"
        default:            return "application/octet-stream"
        }
    }
}
