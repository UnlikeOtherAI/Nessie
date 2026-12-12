import Foundation
import WebKit
import AppKit

// A separate signed application/profile: never inspect or clear daily Nessie.
final class Probe: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    var finished = false
    let started = Date()

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 960, height: 640), configuration: config)
        webView.navigationDelegate = self
        window = NSWindow(contentRect: webView.frame, styleMask: [.titled, .closable], backing: .buffered, defer: false)
        window.title = "Nessie cache engine probe"
        window.contentView = webView
        window.makeKeyAndOrderFront(nil)
        guard let address = ProcessInfo.processInfo.environment["NESSIE_CACHE_PROBE_URL"],
              let url = URL(string: address) else { finish(["error": "missing probe URL"]); return }
        webView.load(URLRequest(url: url))
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { self.finish(["error": "probe timed out"]) }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let script = """
        const result = { origin: location.origin, secure: isSecureContext,
          serviceWorker: 'serviceWorker' in navigator, cacheStorage: 'caches' in window };
        result.previousStorage = localStorage.getItem('nessie.cache-probe');
        localStorage.setItem('nessie.cache-probe', 'survives-process-restart');
        if (result.cacheStorage) {
          const cache = await caches.open('nessie-engine-probe');
          const previous = await cache.match('/probe-persisted');
          result.previousCache = previous ? await previous.text() : null;
          await cache.put('/probe-persisted', new Response('survives-process-restart'));
        }
        if (result.serviceWorker) {
          try {
            const registration = await navigator.serviceWorker.register('/sw.js');
            await navigator.serviceWorker.ready;
            result.registration = registration.scope;
            result.controlled = !!navigator.serviceWorker.controller;
          } catch (error) { result.registrationError = String(error); }
        }
        if (navigator.storage) {
          result.persisted = await navigator.storage.persisted();
          result.persistGranted = await navigator.storage.persist();
          result.estimate = await navigator.storage.estimate();
        }
        result.performance = performance.getEntriesByType('navigation').map(entry => ({
          duration: entry.duration, transferSize: entry.transferSize, responseEnd: entry.responseEnd
        }));
        return JSON.stringify(result);
        """
        webView.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page, completionHandler: { result in
            switch result {
            case .success(let value):
                guard let text = value as? String, let data = text.data(using: .utf8),
                      var record = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    self.finish(["error": "invalid JavaScript result"]); return
                }
                record["nativeElapsedMs"] = Date().timeIntervalSince(self.started) * 1000
                self.finish(record)
            case .failure(let error): self.finish(["error": error.localizedDescription])
            }
        })
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finish(["error": error.localizedDescription])
    }

    func finish(_ record: [String: Any]) {
        guard !finished else { return }
        finished = true
        let data = try! JSONSerialization.data(withJSONObject: record, options: [.prettyPrinted, .sortedKeys])
        let text = String(data: data, encoding: .utf8)!
        UserDefaults.standard.set(text, forKey: "probeResult")
        UserDefaults.standard.synchronize()
        print(text)
        NSApplication.shared.terminate(nil)
    }
}

let app = NSApplication.shared
let probe = Probe()
app.delegate = probe
app.setActivationPolicy(.accessory)
app.run()
