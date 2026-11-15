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
    private typealias Advert = (endpoint: NWEndpoint, id: String, name: String)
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
            var latest: [Advert] = []
            var denied = false
            var finished = false
            let finish = {
                guard !finished else { return }
                finished = true
                browser.cancel()
                continuation.resume(returning: (latest, denied))
            }
            browser.stateUpdateHandler = { state in
                switch state {
                case .waiting(let error), .failed(let error):
                    if case .dns(let code) = error, code == policyDenied { denied = true; finish() }
                    if case .failed = state { finish() }
                default: break
                }
            }
            browser.browseResultsChangedHandler = { results, _ in
                latest = results.compactMap { result -> Advert? in
                    guard case .bonjour(let record) = result.metadata, record["v"] == "1",
                          let advertised = record["id"], !advertised.isEmpty else { return nil }
                    let name = record["name"].flatMap { $0.isEmpty ? nil : $0 } ?? advertised
                    return (result.endpoint, advertised, name)
                }
                if let id, latest.contains(where: { $0.id == id }) { finish() }
            }
            browser.start(queue: queue)
            queue.asyncAfter(deadline: .now() + seconds, execute: finish)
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
            var finished = false
            let finish: ((String, Int)?) -> Void = { value in
                guard !finished else { return }
                finished = true
                connection.cancel()
                continuation.resume(returning: value)
            }
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    if case .hostPort(let host, let port) = connection.currentPath?.remoteEndpoint {
                        finish((text(host), Int(port.rawValue)))
                    } else { finish(nil) }
                case .failed, .cancelled: finish(nil)
                default: break
                }
            }
            connection.start(queue: queue)
            queue.asyncAfter(deadline: .now() + 3) { finish(nil) }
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
