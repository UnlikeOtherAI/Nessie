import Foundation

/// An allowlisted Sentry event envelope. Callers cannot supply text, errors, or context.
final class ErrorReporting: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    enum Fault: String {
        case consoleProvisionalNavigation = "console.provisional_navigation_failed"
        case consoleNavigation = "console.navigation_failed"
        case consoleWebProcess = "console.web_content_process_terminated"
        case describeLaunch = "describe.launch_failed"
        case describeDecode = "describe.decode_failed"
        case pairingLaunch = "pairing.launch_failed"
        case pairingDecode = "pairing.decode_failed"
        case daemonLaunch = "daemon.launch_failed"
        case daemonExit = "daemon.unexpected_exit"
        case daemonSignal = "daemon.unexpected_signal"
    }

    private static let component = "executor-macos-menubar"
    private static let configured: ErrorReporting? = {
        let key = "NESSIE_EXECUTOR_SENTRY_DSN"
        let value = ProcessInfo.processInfo.environment[key] ?? Bundle.main.object(forInfoDictionaryKey: key) as? String
        guard let value, let destination = Destination(value) else { return nil }
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
        return ErrorReporting(destination: destination, version: version)
    }()

    private let destination: Destination
    private let release: String?
    private let lock = NSLock()
    private var sent = [Fault: TimeInterval]()
    private var session: URLSession?

    private init(destination: Destination, version: String?) {
        self.destination = destination
        if let version, version.range(of: #"^[0-9]+(\.[0-9]+){1,3}$"#, options: .regularExpression) != nil {
            release = "\(Self.component)@\(version)"
        } else {
            release = nil
        }
        super.init()
    }

    static func capture(_ fault: Fault, osCode: Int? = nil) {
        configured?.send(fault, osCode: osCode)
    }

    private func transport(for fault: Fault) -> URLSession? {
        lock.lock()
        defer { lock.unlock() }
        let now = ProcessInfo.processInfo.systemUptime
        sent = sent.filter { now - $0.value < 300 }
        guard sent[fault] == nil, sent.values.filter({ now - $0 < 60 }).count < 8 else { return nil }
        sent[fault] = now

        if let session { return session }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 5
        configuration.timeoutIntervalForResource = 10
        let transport = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
        session = transport
        return transport
    }

    private func send(_ fault: Fault, osCode: Int?) {
        guard let transport = transport(for: fault) else { return }
        let eventID = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        var tags = ["component": Self.component, "fault_code": fault.rawValue]
        if let osCode { tags["os_code"] = String(osCode) }
        var event: [String: Any] = [
            "event_id": eventID,
            "timestamp": Date().timeIntervalSince1970,
            "platform": "native",
            "level": "error",
            "message": fault.rawValue,
            "fingerprint": [Self.component, fault.rawValue],
            "tags": tags
        ]
        if let release { event["release"] = release }
        guard let header = try? JSONSerialization.data(withJSONObject: ["event_id": eventID]),
              let payload = try? JSONSerialization.data(withJSONObject: event),
              let item = try? JSONSerialization.data(withJSONObject: ["type": "event", "length": payload.count])
        else { return }
        var request = URLRequest(url: destination.endpoint)
        request.httpMethod = "POST"
        request.setValue("application/x-sentry-envelope", forHTTPHeaderField: "Content-Type")
        let authorization = "Sentry sentry_version=7, sentry_key=\(destination.publicKey)"
        request.setValue(authorization, forHTTPHeaderField: "X-Sentry-Auth")
        let separator = Data([0x0A])
        request.httpBody = header + separator + item + separator + payload + separator
        transport.dataTask(with: request).resume()
    }

    // Reject redirects so the public key and envelope only reach the configured endpoint.
    func urlSession(
        _ session: URLSession, task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
        completionHandler: @escaping @Sendable (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }

    private struct Destination {
        let endpoint: URL
        let publicKey: String

        init?(_ value: String) {
            guard var url = URLComponents(string: value.trimmingCharacters(in: .whitespacesAndNewlines)),
                  url.scheme == "https", let host = url.host, !host.isEmpty,
                  url.password == nil, url.query == nil, url.fragment == nil,
                  let key = url.user, key.range(of: #"^[a-zA-Z0-9]+$"#, options: .regularExpression) != nil
            else { return nil }
            var path = url.path.split(separator: "/")
            guard let project = path.popLast(),
                  project.range(of: #"^[0-9]+$"#, options: .regularExpression) != nil,
                  path.allSatisfy({ part in
                      part.range(of: #"^[a-zA-Z0-9_-]+$"#, options: .regularExpression) != nil
                  }) else { return nil }
            url.user = nil
            url.path = "/" + (path + ["api", project, "envelope"]).joined(separator: "/") + "/"
            guard let endpoint = url.url else { return nil }
            self.endpoint = endpoint
            publicKey = key
        }
    }
}
