import Foundation
import UIKit

/// The iPhone side of the LAN keyboard contract (v1). Status strings, never thrown errors, cross the bridge:
/// ok, unpaired (401: the computer removed this phone), unreachable, untrusted (certificate mismatch),
/// denied (local network access declined), code (pairing code refused), mismatch, rejected.
public actor ComputerLink {
    private static let keys: Set<String> = ["enter", "backspace", "tab", "escape"]
    private var client: PinnedClient?

    public init() {}

    public func discover(seconds: TimeInterval) async -> [String: Any] {
        let found = await ComputerBrowser.browse(seconds: seconds, only: nil)
        var unique: [String: [String: Any]] = [:]
        for computer in found.computers where unique[computer.id] == nil {
            unique[computer.id] = [
                "id": computer.id, "name": computer.name, "host": computer.host, "port": computer.port
            ]
        }
        return ["denied": found.denied, "computers": Array(unique.values)]
    }

    /// The certificate fingerprint a computer presents, so the person can compare it before typing a code.
    public func probe(host: String, port: Int) async -> String? {
        let probe = PinnedClient(host: host, port: port, fingerprint: nil)
        _ = try? await probe.send("GET", "/v1/hello", token: nil, body: nil)
        return probe.trust.seen
    }

    public func pair(host: String, port: Int, id: String, fingerprint: String, code: String) async -> [String: Any] {
        let candidate = PinnedClient(host: host, port: port, fingerprint: fingerprint)
        let deviceName = await MainActor.run { UIDevice.current.name }
        let response: LinkResponse
        do {
            response = try await candidate.send("POST", "/v1/pair", token: nil,
                                                body: ["code": code, "deviceName": deviceName])
        } catch LinkFailure.untrusted {
            return ["status": "untrusted"]
        } catch {
            return ["status": "unreachable"]
        }
        guard (200...299).contains(response.status) else {
            return ["status": (400...403).contains(response.status) || response.status == 429 ? "code" : "rejected"]
        }
        guard let body = response.json, let token = body["deviceToken"] as? String, !token.isEmpty,
              let confirmed = body["id"] as? String else { return ["status": "rejected"] }
        guard confirmed == id else { return ["status": "mismatch"] }
        let name = (body["name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? confirmed
        do {
            try ComputerLinkStore.save(ComputerPairing(id: confirmed, name: name, fingerprint: fingerprint.lowercased(),
                                                       deviceToken: token, host: host, port: port))
        } catch { return ["status": "rejected"] }
        client = candidate
        return ["status": "ok", "name": name]
    }

    public func paired() -> [String: Any]? {
        guard let pairing = ComputerLinkStore.load() else { return nil }
        return ["id": pairing.id, "name": pairing.name]
    }

    /// Finds the paired computer by its advertised id (its address can change), then the last address.
    public func connect() async -> [String: Any] {
        guard var pairing = ComputerLinkStore.load() else { client = nil; return ["status": "unpaired"] }
        let found = await ComputerBrowser.browse(seconds: 3, only: pairing.id)
        var addresses = found.computers.map { ($0.host, $0.port) }
        if !addresses.contains(where: { $0 == (pairing.host, pairing.port) }) {
            addresses.append((pairing.host, pairing.port))
        }
        for (host, port) in addresses {
            let candidate = PinnedClient(host: host, port: port, fingerprint: pairing.fingerprint)
            guard let response = try? await candidate.send("GET", "/v1/hello", token: pairing.deviceToken, body: nil)
            else { continue }
            if response.status == 401 { return removed() }
            guard response.status == 200, let hello = response.json, hello["id"] as? String == pairing.id else {
                continue
            }
            if let name = hello["name"] as? String, !name.isEmpty { pairing.name = name }
            pairing.host = host
            pairing.port = port
            try? ComputerLinkStore.save(pairing)
            client = candidate
            return ["status": "ok", "name": pairing.name]
        }
        client = nil
        return ["status": found.denied ? "denied" : "unreachable"]
    }

    public func type(_ text: String) async -> String {
        guard !text.isEmpty else { return "rejected" }
        return await deliver("/v1/type", ["text": text])
    }

    public func key(_ key: String) async -> String {
        guard Self.keys.contains(key) else { return "rejected" }
        return await deliver("/v1/key", ["key": key])
    }

    public func forget() {
        client = nil
        ComputerLinkStore.forget()
    }

    private func deliver(_ path: String, _ body: [String: Any]) async -> String {
        guard let pairing = ComputerLinkStore.load() else { client = nil; return "unpaired" }
        guard let client else { return "unreachable" }
        do {
            let response = try await client.send("POST", path, token: pairing.deviceToken, body: body)
            switch response.status {
            case 200...299: return "ok"
            case 401: return removed()["status"] as? String ?? "unpaired"
            default: return "rejected"
            }
        } catch {
            self.client = nil
            return "unreachable"
        }
    }

    private func removed() -> [String: Any] {
        forget()
        return ["status": "unpaired"]
    }
}
