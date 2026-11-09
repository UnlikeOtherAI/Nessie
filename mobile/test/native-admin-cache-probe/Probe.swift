import UIKit
import WebKit

/// A separate simulator identity for checking public WebKit cache transport APIs.
@main
@MainActor
final class NativeCacheProbe: UIResponder, UIApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler {
    var window: UIWindow?
    private var webView: WKWebView?
    private var archiveStarted = false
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
        let dataDependency = "data:text/javascript;base64," + Data("export const marker = 'data-module-loaded';".utf8).base64EncodedString()
        let dataModule = """
        import { marker } from '\(dataDependency)';
        reportProbe({dataModule: marker});
        import('\(dataDependency)').then(value => reportProbe({dataLazyModule: value.marker}));
        const blob = new Blob(["postMessage('blob-worker-loaded')"], {type: 'application/javascript'});
        const worker = new Worker(URL.createObjectURL(blob), {type: 'module'});
        worker.onmessage = event => { reportProbe({blobWorker: event.data}); worker.terminate(); };
        worker.onerror = event => reportProbe({blobWorkerError: event.message || 'worker-error'});
        """
        let dataModuleURL = "data:text/javascript;base64," + Data(dataModule.utf8).base64EncodedString()
        let html = """
        <!doctype html><meta name="viewport" content="width=device-width">
        <h1>Nessie cache transport probe</h1><pre id="result">Checking modules…</pre>
        <script>
        window.cacheProbe = { origin: location.origin, href: location.href,
          secureContext: isSecureContext, mode: 'inline', errors: [] };
        window.reportProbe = value => {
          Object.assign(window.cacheProbe, value);
          document.querySelector('#result').textContent = JSON.stringify(window.cacheProbe, null, 2);
          window.webkit.messageHandlers.cacheProbe.postMessage(window.cacheProbe);
        };
        addEventListener('error', event => reportProbe({error: event.message || 'resource-error'}), true);
        localStorage.setItem('nessie-probe-origin', 'persistent-origin');
        document.cookie = 'nessieProbeReadable=present; Path=/; Secure; SameSite=Strict';
        reportProbe({inlineScript: true, cacheAPI: typeof caches});
        caches.open('nessie-native-probe-only').then(async cache => {
          await cache.put('/probe-object', new Response('cache-storage-loaded'));
          const value = await (await cache.match('/probe-object')).text();
          reportProbe({cacheStorage: value});

        }).catch(error => reportProbe({cacheStorageError: String(error)}));
        </script>
        <script type="module" crossorigin="anonymous" src="nessie-static://accepted/main.js"></script>
        <script type="module" src="\(dataModuleURL)"></script>
        """
        webView.loadSimulatedRequest(URLRequest(url: URL(string: "https://nessie-cache-probe.invalid/conversation")!),
                                     responseHTML: html)
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(8))
            guard let self, let webView = self.webView else { return }
            do {
                let value = try await webView.evaluateJavaScript("window.cacheProbe")
                self.writeReport(value as? [String: Any] ?? ["evaluationError": "no result"])
                if !self.archiveStarted { self.startArchiveProbe(webView) }
            } catch { self.writeReport(["evaluationError": error.localizedDescription]) }
        }
        return true
    }

    private func startArchiveProbe(_ webView: WKWebView) {
        archiveStarted = true
        let origin = "https://nessie-cache-probe.invalid"
        let html = """
        <!doctype html><meta name="viewport" content="width=device-width">
        <h1>Nessie archive transport probe</h1><pre id="result">Checking archive…</pre>
        <script>
        window.cacheProbe = {mode:'archive', origin:location.origin, href:location.href,
          secureContext:isSecureContext, cookiePreserved:document.cookie.includes('nessieProbeReadable=present'),
          localStoragePreserved:localStorage.getItem('nessie-probe-origin') === 'persistent-origin'};
        window.reportProbe = value => {
          Object.assign(window.cacheProbe, value);
          document.querySelector('#result').textContent = JSON.stringify(window.cacheProbe, null, 2);
          window.webkit.messageHandlers.cacheProbe.postMessage(window.cacheProbe);
        };
        addEventListener('error', event => reportProbe({error:event.message || 'resource-error'}), true);
        caches.open('nessie-native-probe-only').then(async cache => {
          const response = await cache.match('/probe-object');
          reportProbe({cachePreserved: response ? (await response.text()) === 'cache-storage-loaded' : false});
        }).catch(error => reportProbe({cacheError:String(error)}));
        reportProbe({inlineScript:true});
        </script>
        <script type="module" src="/main.js"></script>
        """
        let scripts: [String: String] = [
            "/main.js": """
            import {marker} from './dependency.js';
            reportProbe({module:marker});
            import('./lazy.js').then(value => reportProbe({lazyModule:value.marker})).catch(error => reportProbe({lazyError:String(error)}));
            fetch('/data.json').then(response => response.json()).then(value => reportProbe({jsonFetch:value.marker})).catch(error => reportProbe({fetchError:String(error)}));
            const worker = new Worker('/worker.js', {type:'module'});
            worker.onmessage = event => {reportProbe({worker:event.data});worker.terminate();};
            worker.onerror = event => reportProbe({workerError:event.message || 'worker-error'});
            """,
            "/dependency.js": "export const marker = 'archive-module-loaded';",
            "/lazy.js": "export const marker = 'archive-lazy-loaded';",
            "/worker.js": "postMessage('archive-worker-loaded');",
            "/data.json": "{\"marker\":\"archive-json-loaded\"}"
        ]
        let subresources = scripts.map { path, source -> [String: Any] in
            ["WebResourceURL": origin + path, "WebResourceMIMEType": path.hasSuffix(".json") ? "application/json" : "application/javascript",
             "WebResourceTextEncodingName": "UTF-8", "WebResourceData": Data(source.utf8)]
        }
        let archive: [String: Any] = [
            "WebMainResource": ["WebResourceURL": origin + "/archive", "WebResourceMIMEType": "text/html",
                                "WebResourceTextEncodingName": "UTF-8", "WebResourceData": Data(html.utf8)],
            "WebSubresources": subresources
        ]
        guard let data = try? PropertyListSerialization.data(fromPropertyList: archive, format: .binary, options: 0),
              let url = URL(string: origin + "/archive") else { return }
        let response = URLResponse(url: url, mimeType: "application/x-webarchive", expectedContentLength: data.count, textEncodingName: nil)
        webView.loadSimulatedRequest(URLRequest(url: url), response: response, responseData: data)
        Task { @MainActor [weak self, weak webView] in
            try? await Task.sleep(for: .seconds(8))
            guard let self, let webView else { return }
            do {
                let value = try await webView.evaluateJavaScript("window.cacheProbe")
                self.writeReport(value as? [String: Any] ?? ["archiveEvaluationError": "no result"])
                self.startLinkedProbe(webView)
            } catch { self.writeReport(["archiveEvaluationError": error.localizedDescription]) }
        }
    }

    private func startLinkedProbe(_ webView: WKWebView) {
        guard let resource = Bundle.main.url(forResource: "document-probe", withExtension: "js"),
              let script = try? String(contentsOf: resource, encoding: .utf8) else {
            writeReport(["linkedProbeError": "missing compiled document-probe.js"])
            return
        }
        let escaped = script.replacingOccurrences(of: "</script", with: "<\\/script")
        let html = """
        <!doctype html><title>Nessie document transport probe</title>
        <script>\(escaped)</script>
        <script>NessieDocumentProbe.runDocumentProbe().catch(error => {
          window.webkit.messageHandlers.cacheProbe.postMessage({linkedProbeError:String(error)});
        });</script>
        """
        webView.loadSimulatedRequest(URLRequest(url: URL(string: "https://nessie-cache-probe.invalid/conversation")!),
                                     responseHTML: html)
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
