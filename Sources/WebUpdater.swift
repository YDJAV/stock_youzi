import Foundation

/// 网页资源热更新
/// 把内置 web 资源复制到沙盒 Documents/web 后提供服务；之后启动时对比 GitHub 上的
/// web-version.json，发现更高版本就逐个文件覆盖。改页面不必重新签名装 ipa。
final class WebUpdater {

    static let shared = WebUpdater()

    /// 仓库里的 web 目录（raw 直链，公开仓库无需鉴权）
    private static let remoteBase = "https://raw.githubusercontent.com/YDJAV/stock_youzi/main/web"
    private static let versionURL = "https://raw.githubusercontent.com/YDJAV/stock_youzi/main/web-version.json"

    /// 实际对外提供服务的目录
    private(set) var root: URL

    private init() {
        let doc = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        root = doc.appendingPathComponent("web", isDirectory: true)
    }

    var bundleVersion: String {
        (Bundle.main.infoDictionary?["WebVersion"] as? String) ?? "0"
    }

    var localVersion: String {
        let f = root.appendingPathComponent(".version")
        let v = (try? String(contentsOf: f, encoding: .utf8)) ?? ""
        let t = v.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.isEmpty ? "0" : t
    }

    /// 启动时同步执行：保证沙盒里有可用的一份网页资源
    func prepareSync() {
        let fm = FileManager.default
        let ready = root.appendingPathComponent(".ready")
        if fm.fileExists(atPath: ready.path) {
            /* 装了新 ipa（包内版本更高）时，用包内资源覆盖沙盒旧副本 */
            if compare(bundleVersion, localVersion) > 0 {
                copyFromBundle()
                writeVersion(bundleVersion)
            }
            return
        }
        copyFromBundle()
        writeVersion(bundleVersion)
    }

    private func copyFromBundle() {
        let fm = FileManager.default
        let bundleWeb = Bundle.main.bundleURL.appendingPathComponent("web")
        try? fm.removeItem(at: root)
        try? fm.createDirectory(at: root, withIntermediateDirectories: true)
        if let items = try? fm.contentsOfDirectory(at: bundleWeb, includingPropertiesForKeys: nil) {
            for it in items {
                let dst = root.appendingPathComponent(it.lastPathComponent)
                try? fm.copyItem(at: it, to: dst)
            }
        }
    }

    private func writeVersion(_ v: String) {
        try? v.write(to: root.appendingPathComponent(".version"), atomically: true, encoding: .utf8)
        try? "1".write(to: root.appendingPathComponent(".ready"), atomically: true, encoding: .utf8)
    }

    /// 检查并下载新版；有实际更新时回调 true
    func checkForUpdate(completion: ((Bool) -> Void)? = nil) {
        guard let url = URL(string: Self.versionURL) else { completion?(false); return }
        var req = URLRequest(url: url)
        req.timeoutInterval = 15
        req.cachePolicy = .reloadIgnoringLocalCacheData

        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            guard let self = self else { return }
            guard let data = data,
                  let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  let ver = obj["version"] as? String,
                  let files = obj["files"] as? [String], !files.isEmpty else {
                completion?(false)
                return
            }
            if self.compare(ver, self.localVersion) <= 0 {
                completion?(false)
                return
            }
            if self.download(files: files, version: ver) {
                completion?(true)
            } else {
                completion?(false)
            }
        }.resume()
    }

    private func download(files: [String], version: String) -> Bool {
        let sem = DispatchSemaphore(value: 0)
        var allOK = true
        var pending = files.count
        if pending == 0 { return false }

        for f in files {
            guard let u = URL(string: "\(Self.remoteBase)/\(f)") else {
                pending -= 1
                allOK = false
                continue
            }
            var req = URLRequest(url: u)
            req.timeoutInterval = 20
            req.cachePolicy = .reloadIgnoringLocalCacheData
            URLSession.shared.dataTask(with: req) { [weak self] data, resp, _ in
                guard let self = self else { return }
                if let data = data, data.count > 64,
                   let http = resp as? HTTPURLResponse, http.statusCode == 200 {
                    let dst = self.root.appendingPathComponent(f)
                    do { try data.write(to: dst, options: .atomic) } catch { allOK = false }
                } else {
                    allOK = false
                }
                pending -= 1
                if pending <= 0 { sem.signal() }
            }.resume()
        }
        _ = sem.wait(timeout: .now() + 30)
        if allOK { writeVersion(version) }
        return allOK
    }

    private func compare(_ a: String, _ b: String) -> Int {
        let x = a.split(separator: ".").map { Int($0) ?? 0 }
        let y = b.split(separator: ".").map { Int($0) ?? 0 }
        for i in 0..<max(x.count, y.count) {
            let l = i < x.count ? x[i] : 0
            let r = i < y.count ? y[i] : 0
            if l != r { return l > r ? 1 : -1 }
        }
        return 0
    }
}
