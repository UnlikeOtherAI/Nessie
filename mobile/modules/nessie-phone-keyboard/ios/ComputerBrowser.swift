import Foundation
import Network

struct FoundComputer {
    let id: String
    let name: String
    let host: String
    let port: Int
}

/// Finds receivers advertising `_nessie-dictation._tcp` (TXT `v=1`, `id`, `name`) and resolves them to IPv4.
/// An address found this way is only a hint: every request is still pinned to the paired certificate.
enum ComputerBrowser {
    private struct Advert {
        let endpoint: NWEndpoint
        let id: String
        let name: String
    }
    /// kDNSServiceErr_PolicyDenied: the person declined local network access.
    private static let policyDenied: Int32 = -65_570

    static func browse(seconds: TimeInterval, only id: String?) async -> (computers: [FoundComputer], denied: Bool) {
        let (adverts, denied) = await collect(seconds: seconds, only: id)
        var computers: [FoundComputer] = []
        for advert in adverts where id == nil || advert.id == id {
            guard let (host, port) = await resolve(advert.endpoint) else { continue }
            computers.append(FoundComputer(id: advert.id, name: advert.name, host: host, port: port))
        }
        return (computers, denied)
    }

    private static func collect(seconds: TimeInterval, only id: String?) async -> ([Advert], Bool) {
        await withCheckedContinuation { continuation in
            let queue = DispatchQueue(label: "works.nessie.computer-link.browse")
            let parameters = NWParameters()
            parameters.includePeerToPeer = false
            let browser = NWBrowser(for: .bonjourWithTXTRecord(type: "_nessie-dictation._tcp", domain: nil),
                                    using: parameters)
            let search = Search(browser: browser) { continuation.resume(returning: $0) }
            browser.stateUpdateHandler = { state in
                switch state {
                case .waiting(let error), .failed(let error):
                    if case .dns(let code) = error, code == policyDenied { search.denied = true; search.finish() }
                    if case .failed = state { search.finish() }
                default: break
                }
            }
            browser.browseResultsChangedHandler = { results, _ in
                search.latest = results.compactMap { result -> Advert? in
                    guard case .bonjour(let record) = result.metadata, record["v"] == "1",
                          let advertised = record["id"], !advertised.isEmpty else { return nil }
                    let name = record["name"].flatMap { $0.isEmpty ? nil : $0 } ?? advertised
                    return Advert(endpoint: result.endpoint, id: advertised, name: name)
                }
                if let id, search.latest.contains(where: { $0.id == id }) { search.finish() }
            }
            browser.start(queue: queue)
            queue.asyncAfter(deadline: .now() + seconds) { search.finish() }
        }
    }

    private static func resolve(_ endpoint: NWEndpoint) async -> (String, Int)? {
        await withCheckedContinuation { continuation in
            let queue = DispatchQueue(label: "works.nessie.computer-link.resolve")
            let parameters = NWParameters.tcp
            if let options = parameters.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options {
                options.version = .v4
            }
            let connection = NWConnection(to: endpoint, using: parameters)
            let once = Once<(String, Int)?> { value in
                connection.cancel()
                continuation.resume(returning: value)
            }
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    if case .hostPort(let host, let port) = connection.currentPath?.remoteEndpoint {
                        once.finish((text(host), Int(port.rawValue)))
                    } else { once.finish(nil) }
                case .failed, .cancelled: once.finish(nil)
                default: break
                }
            }
            connection.start(queue: queue)
            queue.asyncAfter(deadline: .now() + 3) { once.finish(nil) }
        }
    }

    /// Browse state. Every access happens on the browser's own serial queue.
    private final class Search: @unchecked Sendable {
        var latest: [Advert] = []
        var denied = false
        private var done = false
        private let browser: NWBrowser
        private let resume: (([Advert], Bool)) -> Void

        init(browser: NWBrowser, resume: @escaping (([Advert], Bool)) -> Void) {
            self.browser = browser
            self.resume = resume
        }

        func finish() {
            guard !done else { return }
            done = true
            browser.cancel()
            resume((latest, denied))
        }
    }

    /// Resumes once. Every call happens on the connection's own serial queue.
    private final class Once<Value>: @unchecked Sendable {
        private var done = false
        private let resume: (Value) -> Void

        init(resume: @escaping (Value) -> Void) { self.resume = resume }

        func finish(_ value: Value) {
            guard !done else { return }
            done = true
            resume(value)
        }
    }

    private static func text(_ host: NWEndpoint.Host) -> String {
        let value: String
        switch host {
        case .ipv4(let address): value = "\(address)"
        case .ipv6(let address): value = "\(address)"
        case .name(let name, _): value = name
        @unknown default: value = "\(host)"
        }
        return value.split(separator: "%").first.map(String.init) ?? value
    }
}
