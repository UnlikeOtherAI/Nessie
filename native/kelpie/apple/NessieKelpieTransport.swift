import Foundation
import KelpieBrowser

protocol NessieKelpieAccountTransport {
    func request(_ path: String, method: String, body: Data?, version: String?, grant: NessieKelpieGrant) async throws -> KelpieUOASession.Response
    func settingsSocket(namespace: String, key: String, grant: NessieKelpieGrant) throws -> URLSessionWebSocketTask
    func close()
}

/// The access grant never enters renderer cookies, URL parameters, disk caches or redirects.
final class NessieKelpieTransport: NessieKelpieAccountTransport {
    private let session: URLSession

    init() {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = 20
        config.timeoutIntervalForResource = 25
        session = URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
    }

    func request(_ path: String, method: String, body: Data?, version: String?, grant: NessieKelpieGrant) async throws -> KelpieUOASession.Response {
        let route: String
        switch (method, path) {
        case ("GET", "/oauth/me"): route = "/embedded/kelpie/me"
        case ("GET", "/oauth/me/avatar"): route = "/embedded/kelpie/me/avatar"
        case ("GET", "/oauth/me/settings/browser/bookmarks"), ("PUT", "/oauth/me/settings/browser/bookmarks"):
            route = "/embedded/kelpie/me/settings/browser/bookmarks"
        case ("POST", "/oauth/kelpie/connect"):
            guard let body, let value = try JSONSerialization.jsonObject(with: body) as? [String: String],
                  value == ["resource": grant.resource] else { throw KelpieUOASession.Failure(status: 400) }
            route = "/embedded/kelpie/connect"
        default: throw KelpieUOASession.Failure(status: 403)
        }
        guard (body?.count ?? 0) <= 1_048_576,
              let url = URL(string: NessieKelpieGrant.issuer + route) else { throw KelpieUOASession.Failure(status: 400) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.httpBody = body
        request.setValue("Bearer \(grant.accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let version { request.setValue(version, forHTTPHeaderField: "If-Match") }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw KelpieUOASession.Failure(status: 503) }
        guard (200..<300).contains(http.statusCode) else { throw KelpieUOASession.Failure(status: http.statusCode) }
        guard data.count <= 1_048_576 else { throw KelpieUOASession.Failure(status: 502) }
        return KelpieUOASession.Response(data: data, version: http.value(forHTTPHeaderField: "ETag"))
    }

    func settingsSocket(namespace: String, key: String, grant: NessieKelpieGrant) throws -> URLSessionWebSocketTask {
        guard namespace == "browser", key == "bookmarks",
              let url = URL(string: "wss://authentication.unlikeotherai.com/embedded/kelpie/me/settings/browser/bookmarks/events") else {
            throw KelpieUOASession.Failure(status: 403)
        }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(grant.accessToken)", forHTTPHeaderField: "Authorization")
        return session.webSocketTask(with: request)
    }

    func close() { session.invalidateAndCancel() }

    private final class NoRedirects: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }
}
