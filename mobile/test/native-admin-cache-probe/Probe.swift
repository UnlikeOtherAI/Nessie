import UIKit
import WebKit

/// A separate simulator identity for checking public WebKit cache transport APIs.
@main
final class NativeCacheProbe: UIResponder, UIApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    var window: UIWindow?
    private var webView: WKWebView?
    private var reports: [[String: Any]] = []
    private let resources = ProbeResources()

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.setURLSchemeHandler(resources, forURLScheme: "nessie-static")
        configuration.userContentController.add(self, name: "cacheProbe")
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        self.webView = webView
        let controller = UIViewController()
        controller.view = webView
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
        let html = """
        <!doctype html><meta name="viewport" content="width=device-width">
        <h1>Nessie cache transport probe</h1><pre id="result">Checking modules…</pre>
        <script>
        window.cacheProbe = { origin: location.origin, href: location.href,
          secureContext: isSecureContext, errors: [] };
        window.reportProbe = value => {
          Object.assign(window.cacheProbe, value);
          document.querySelector('#result').textContent = JSON.stringify(window.cacheProbe, null, 2);
          window.webkit.messageHandlers.cacheProbe.postMessage(window.cacheProbe);
        };
        addEventListener('error', event => reportProbe({error: event.message || 'resource-error'}), true);
        reportProbe({inlineScript: true});
        </script>
        <script type="module" crossorigin="anonymous" src="nessie-static://accepted/main.js"></script>
        """
        webView.loadSimulatedRequest(URLRequest(url: URL(string: "https://nessie-cache-probe.invalid/conversation")!),
                                     responseHTML: html)
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(8))
            guard let self, let webView = self.webView else { return }
            webView.evaluateJavaScript("window.cacheProbe") { [weak self] value, error in
                guard let self else { return }
                self.writeReport(value as? [String: Any] ?? ["evaluationError": error?.localizedDescription ?? "no result"])
            }
        }
        return true
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let report = message.body as? [String: Any] else { return }
        reports.append(report)
        writeReport(report)
    }

    private func writeReport(_ current: [String: Any]) {
        let result: [String: Any] = ["schema": 1, "current": current, "reports": reports,
                                     "resourceRequests": resources.requests]
        guard let data = try? JSONSerialization.data(withJSONObject: result, options: [.sortedKeys, .prettyPrinted]),
              let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return }
        try? data.write(to: directory.appendingPathComponent("cache-probe.json"), options: .atomic)
    }
}

private final class ProbeResources: NSObject, WKURLSchemeHandler {
    private(set) var requests: [String] = []

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == "accepted" else { return }
        requests.append(url.absoluteString)
        let source: String
        let mime: String
        switch url.path {
        case "/main.js":
            mime = "application/javascript"
            source = """
            import { marker } from './dependency.js';
            reportProbe({module: marker});
            try {
              const lazy = await import('./lazy.js');
              reportProbe({lazyModule: lazy.marker});
              const response = await fetch('nessie-static://accepted/data.json');
              reportProbe({jsonFetch: (await response.json()).marker});
            } catch (error) { reportProbe({moduleError: String(error)}); }
            try {
              const worker = new Worker('nessie-static://accepted/worker.js', {type: 'module'});
              worker.onmessage = event => { reportProbe({worker: event.data}); worker.terminate(); };
              worker.onerror = event => reportProbe({workerError: event.message || 'worker-error'});
            } catch (error) { reportProbe({workerError: String(error)}); }
            """
        case "/dependency.js": mime = "application/javascript"; source = "export const marker = 'module-loaded';"
        case "/lazy.js": mime = "application/javascript"; source = "export const marker = 'lazy-module-loaded';"
        case "/worker.js": mime = "application/javascript"; source = "postMessage('worker-loaded');"
        case "/data.json": mime = "application/json"; source = "{\"marker\":\"json-loaded\"}"
        default:
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let data = Data(source.utf8)
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
            "Content-Type": mime + "; charset=utf-8", "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-store", "Content-Length": String(data.count)
        ])!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
