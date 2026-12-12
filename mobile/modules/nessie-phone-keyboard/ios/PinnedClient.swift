import CryptoKit
import Foundation

/// Accepts exactly one server certificate: the leaf whose DER SHA-256 matches the paired fingerprint.
/// With no expected fingerprint it accepts nothing and only records what the server presented.
final class PinnedTrust: NSObject, URLSessionDelegate {
    private let expected: String?
    private let lock = NSLock()
    private var observed: String?

    init(expected: String?) { self.expected = expected?.lowercased() }

    var seen: String? { lock.lock(); defer { lock.unlock() }; return observed }
    var mismatched: Bool { guard let seen else { return false }; return seen != expected }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              let trust = challenge.protectionSpace.serverTrust,
              let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        let digest = SHA256.hash(data: SecCertificateCopyData(leaf) as Data)
            .map { String(format: "%02x", $0) }.joined()
        lock.lock(); observed = digest; lock.unlock()
        if let expected, digest == expected {
            completionHandler(.useCredential, URLCredential(trust: trust))
        } else {
            completionHandler(.cancelAuthenticationChallenge, nil)
        }
    }
}

enum LinkFailure: Error { case unreachable, untrusted }

struct LinkResponse {
    let status: Int
    let body: Data
    var json: [String: Any]? { (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] }
}

/// One HTTPS client per computer address, pinned to that computer's certificate.
final class PinnedClient {
    let host: String
    let port: Int
    let trust: PinnedTrust
    private let session: URLSession

    init(host: String, port: Int, fingerprint: String?) {
        self.host = host
        self.port = port
        trust = PinnedTrust(expected: fingerprint)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 10
        configuration.waitsForConnectivity = false
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        session = URLSession(configuration: configuration, delegate: trust, delegateQueue: nil)
    }

    deinit { session.invalidateAndCancel() }

    func send(_ method: String, _ path: String, token: String?, body: [String: Any]?) async throws -> LinkResponse {
        let address = host.contains(":") ? "[\(host)]" : host
        guard (1...65_535).contains(port), let url = URL(string: "https://\(address):\(port)\(path)") else {
            throw LinkFailure.unreachable
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        do {
            let (data, response) = try await session.data(for: request)
            return LinkResponse(status: (response as? HTTPURLResponse)?.statusCode ?? 0, body: data)
        } catch {
            throw trust.mismatched ? LinkFailure.untrusted : LinkFailure.unreachable
        }
    }
}
