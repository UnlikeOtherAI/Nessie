import Foundation
import KelpieBrowser

private final class AccountTransport: NessieKelpieAccountTransport {
    var owner = "person-a"
    var hold = false
    var pending: CheckedContinuation<KelpieUOASession.Response, Error>?
    var closed = false
    var requests = 0

    func request(_ path: String, method: String, body: Data?, version: String?, grant: NessieKelpieGrant) async throws -> KelpieUOASession.Response {
        requests += 1
        precondition(path == "/oauth/me" && method == "GET")
        if hold { return try await withCheckedThrowingContinuation { pending = $0 } }
        return response()
    }

    func response() -> KelpieUOASession.Response {
        KelpieUOASession.Response(data: try! JSONSerialization.data(withJSONObject: ["sub": owner]))
    }

    func settingsSocket(namespace: String, key: String, grant: NessieKelpieGrant) throws -> URLSessionWebSocketTask {
        throw KelpieUOASession.Failure(status: 503)
    }

    func close() { closed = true }
}

@MainActor
private final class Presentation: NessieKelpiePresentation {
    var shown = 0
    var sessions: [KelpieBrowserSession] = []
    var closed = 0
    func show(_ browser: KelpieBrowserSession) async throws { shown += 1; sessions.append(browser) }
    var hidden = 0
    func hide() { hidden += 1 }
    func close() { closed += 1 }
}

@main
struct SessionBoundary {
    @MainActor
    static func main() async throws {
        let transport = AccountTransport()
        let initial = grant()
        let session = NessieKelpieSession(grant: initial, transport: transport) { _, _, _ in }
        try await session.verifyOwner()
        precondition(transport.requests == 1)
        transport.owner = "person-b"
        try await denied { try await session.verifyOwner() }
        try await denied { try await session.updateFromHost(grant(token: "untrusted-replacement")) }
        precondition(session.grant?.accessToken == initial.accessToken)
        session.retire()
        precondition(transport.closed)

        let delayed = AccountTransport()
        delayed.hold = true
        let retiring = NessieKelpieSession(grant: initial, transport: delayed) { _, _, _ in }
        let request = Task { try await retiring.verifyOwner() }
        for _ in 0..<1_000 {
            if delayed.pending != nil { break }
            await Task.yield()
        }
        precondition(delayed.pending != nil)
        retiring.retire()
        delayed.pending?.resume(returning: delayed.response())
        try await denied { try await request.value }

        let localTransport = AccountTransport()
        let localSession = NessieKelpieSession(subject: "person-a", binding: String(repeating: "b", count: 64),
                                               accountLabel: "Person A", transport: localTransport) { _, _, _ in }
        precondition(localSession.grant == nil && localSession.uoaSession.subject == nil)
        precondition(localSession.uoaSession.accountLabel == "Person A")
        try await denied { try await localSession.verifyOwner() }
        precondition(localTransport.requests == 0)
        try await localSession.updateFromHost(initial)
        precondition(localSession.uoaSession.subject == "person-a")
        localSession.deauthorize()
        precondition(localSession.grant == nil && localSession.uoaSession.subject == nil && !localTransport.closed)
        localSession.retire()

        let presentation = Presentation()
        let wrongOwner = AccountTransport()
        wrongOwner.owner = "person-b"
        let nonce = UUID()
        let controller = NessieKelpieController(nonce: nonce, presentation: presentation, transport: { wrongOwner }) { _ in }
        let message: [String: Any] = [
            "type": "nessie:kelpie", "protocolVersion": 1, "nonce": nonce.uuidString,
            "requestId": UUID().uuidString, "action": "open", "grant": object()
        ]
        try await denied { try await controller.receive(JSONSerialization.data(withJSONObject: message)) }
        precondition(presentation.shown == 0 && wrongOwner.closed)
        var foreignDocument = message
        foreignDocument["nonce"] = UUID().uuidString
        do {
            try await controller.receive(JSONSerialization.data(withJSONObject: foreignDocument))
            preconditionFailure("Foreign document accepted")
        } catch let error as KelpieUOASession.Failure { precondition(error.status == 400) }
        precondition(wrongOwner.requests == 1)
        let retainedPresentation = Presentation()
        let retainedTransport = AccountTransport()
        let retained = NessieKelpieController(nonce: nonce, presentation: retainedPresentation, transport: { retainedTransport }) { _ in }
        let open = try JSONSerialization.data(withJSONObject: message)
        try await retained.receive(open)
        let original = retainedPresentation.sessions[0]
        retained.hide()
        precondition(retainedPresentation.hidden == 1 && !retainedTransport.closed)
        try await retained.receive(open)
        precondition(retainedPresentation.sessions.count == 2 && retainedPresentation.sessions[1] === original)
        retained.retire()
        precondition(retainedTransport.closed && retainedPresentation.closed >= 2)
        let localPresentation = Presentation()
        let unavailable = AccountTransport()
        var connections: [[String: Any]] = []
        let localController = NessieKelpieController(nonce: nonce, presentation: localPresentation, transport: { unavailable }) { connections.append($0) }
        let localMessage: [String: Any] = ["type": "nessie:kelpie", "protocolVersion": 1, "nonce": nonce.uuidString,
            "requestId": UUID().uuidString, "action": "openLocal",
            "profile": ["subject": "person-a", "session": String(repeating: "b", count: 64), "accountLabel": "Person A"]]
        let localOpen = try JSONSerialization.data(withJSONObject: localMessage)
        var prepareMessage = localMessage
        prepareMessage["action"] = "prepareLocal"
        try await localController.receive(JSONSerialization.data(withJSONObject: prepareMessage))
        precondition(localPresentation.shown == 0 && connections.count == 1)
        try await localController.receive(localOpen)
        precondition(unavailable.requests == 0 && localPresentation.sessions.count == 1)
        localController.hide()
        try await localController.receive(localOpen)
        precondition(localPresentation.sessions[0] === localPresentation.sessions[1])
        precondition(connections.count == 3)
        for connection in connections {
            precondition(connection["action"] as? String == "connection")
            precondition((connection["installationId"] as? String).flatMap(UUID.init(uuidString:)) != nil)
            precondition(connection["session"] as? String == String(repeating: "b", count: 64))
        }
        precondition(connections[0]["installationId"] as? String == connections[1]["installationId"] as? String)
        localController.retire()
        print("PASS: local presentation without authority, grant verification, revocation, retained runtime and document boundaries")
    }

    static func grant(token: String = "synthetic-token") -> NessieKelpieGrant {
        try! NessieKelpieGrant.decode(JSONSerialization.data(withJSONObject: object(token: token)))
    }

    static func object(token: String = "synthetic-token") -> [String: Any] {
        ["issuer": NessieKelpieGrant.issuer, "subject": "person-a", "session": String(repeating: "a", count: 64),
         "accessToken": token, "expiresAt": (Date().timeIntervalSince1970 + 100) * 1_000, "resource": NessieKelpieGrant.resource]
    }

    @MainActor
    static func denied(_ operation: () async throws -> Void) async throws {
        do {
            try await operation()
            preconditionFailure("Unverified authority accepted")
        } catch let error as KelpieUOASession.Failure { precondition(error.status == 401) }
    }
}
