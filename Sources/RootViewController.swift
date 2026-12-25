import UIKit
import WebKit

final class RootViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {

    private var webView: WKWebView!
    private var server: LocalHTTPServer?
    private var serverPort: UInt16?
    private var startingServer = false

    override var prefersStatusBarHidden: Bool { return false }
    override var preferredStatusBarStyle: UIStatusBarStyle { return .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()

        view.backgroundColor = .black

        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.websiteDataStore = .default()
        cfg.preferences.javaScriptCanOpenWindowsAutomatically = true
        /* 网页 → 原生 桥：手动检查更新 / 读取版本 */
        cfg.userContentController.add(self, name: "yzBridge")

        let wv = WKWebView(frame: view.bounds, configuration: cfg)
        wv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        wv.navigationDelegate = self
        wv.uiDelegate = self
        wv.isOpaque = false
        wv.backgroundColor = .black
        wv.scrollView.backgroundColor = .black
        wv.scrollView.bounces = false
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        wv.allowsBackForwardNavigationGestures = false
        wv.allowsLinkPreview = false
        view.addSubview(wv)
        webView = wv

        startLocalServer()
    }

    // MARK: - 本地静态服务（固定端口，保证 localStorage 归属同一个 origin）

    private func startLocalServer() {
        if startingServer { return }
        startingServer = true

        /* 优先用沙盒里的网页资源，支持热更新；首次启动从包内复制一份过去 */
        WebUpdater.shared.prepareSync()
        let root = WebUpdater.shared.root
        let srv = LocalHTTPServer(root: root)
        server = srv

        srv.start(ports: [8724, 8725, 8726, 8727, 8730, 8731]) { [weak self] port in
            guard let self = self else { return }
            self.serverPort = port
            DispatchQueue.main.async {
                self.loadPage()
            }
            } onFailure: { [weak self] in
                guard let self = self else { return }
                self.serverPort = nil
                DispatchQueue.main.async { self.loadBundledFile() }
        }
    }

    /// 手动更新：由网页「我的」页按钮经 yzBridge 触发（不再启动自动更新）
    private func manualUpdate() {
        DispatchQueue.global(qos: .utility).async { [weak self] in
            WebUpdater.shared.checkForUpdate { updated in
                DispatchQueue.main.async {
                    guard let self = self else { return }
                    let local = WebUpdater.shared.localVersion
                    self.js("window.__yzNativeUpdateResult && window.__yzNativeUpdateResult({updated:\(updated ? "true" : "false"),local:'\(local)'});")
                    if updated {
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
                            self?.loadPage()
                        }
                    }
                }
            }
        }
    }

    private func js(_ code: String) {
        webView?.evaluateJavaScript(code, completionHandler: nil)
    }

    // MARK: - WKScriptMessageHandler（网页桥）

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "yzBridge", let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }
        switch action {
        case "getVersion":
            let local = WebUpdater.shared.localVersion
            let bundle = WebUpdater.shared.bundleVersion
            js("window.__yzNativeVersion && window.__yzNativeVersion({local:'\(local)',bundle:'\(bundle)'});")
        case "checkUpdate":
            manualUpdate()
        default:
            break
        }
    }

    private func loadPage() {
        guard let port = serverPort else { loadBundledFile(); return }
        let url = URL(string: "http://127.0.0.1:\(port)/index.html")!
        webView.load(URLRequest(url: url))
    }

    private func loadBundledFile() {
        let root = WebUpdater.shared.root
        let file = root.appendingPathComponent("index.html")
        webView.loadFileURL(file, allowingReadAccessTo: root)
    }

    private func reloadAfterDelay() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in
            guard let self = self else { return }
            if self.serverPort != nil { self.loadPage() } else { self.loadBundledFile() }
        }
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.evaluateJavaScript("document.body.style.backgroundColor='#000000';") { _, _ in }
        let local = WebUpdater.shared.localVersion
        let bundle = WebUpdater.shared.bundleVersion
        webView.evaluateJavaScript("window.__YZ_NATIVE__={local:'\(local)',bundle:'\(bundle)',bridge:true};", completionHandler: nil)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        reloadAfterDelay()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        reloadAfterDelay()
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // 全部留在应用内，避免跳到 Safari（原安卓壳也是这个策略）
        decisionHandler(.allow)
    }

    // MARK: - WKUIDelegate

    func webView(_ webView: WKWebView,
                 createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction,
                 windowFeatures: WKWindowFeatures) -> WKWebView? {
        if navigationAction.targetFrame == nil {
            webView.load(navigationAction.request)
        }
        return nil
    }
}
