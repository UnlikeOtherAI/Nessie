import CoreFoundation
import Foundation
import KelpieBrowser

/// A host owns the container; every control inside it belongs to Kelpie.
@MainActor
protocol NessieKelpiePresentation: AnyObject {
    var isVisible: Bool { get }
    func show(_ browser: KelpieBrowserSession) async throws
    func hide()
    func close()
}

extension NessieKelpiePresentation {
    var isVisible: Bool { false }
}

@MainActor
final class NessieKelpieController {
    private let nonce: UUID
    private let emit: ([String: Any]) -> Void
    private let presentation: NessieKelpiePresentation
    private let transportFactory: () -> any NessieKelpieAccountTransport
    private var provider: NessieKelpieSession?
    private var browser: KelpieBrowserSession?
    private var generation = UUID()

    init(nonce: UUID, presentation: NessieKelpiePresentation,
         transport: @escaping () -> any NessieKelpieAccountTransport = { NessieKelpieTransport() },
         emit: @escaping ([String: Any]) -> Void) {
        transportFactory = transport
        self.nonce = nonce
        self.presentation = presentation
        self.emit = emit
    }

    func receive(_ data: Data) async throws {
        guard data.count <= 24_576,
              let message = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              message["type"] as? String == "nessie:kelpie",
              let version = message["protocolVersion"] as? NSNumber,
              CFGetTypeID(version) != CFBooleanGetTypeID(), version.doubleValue == 1,
              (message["nonce"] as? String).flatMap(UUID.init(uuidString:)) == nonce,
              let request = message["requestId"] as? String, let requestID = UUID(uuidString: request),
              let action = message["action"] as? String else { throw KelpieUOASession.Failure(status: 400) }
        let base: Set<String> = ["type", "protocolVersion", "nonce", "requestId", "action"]
        switch action {
        case "openLocal", "prepareLocal":
            #if !os(macOS)
            guard action == "openLocal" else { throw KelpieUOASession.Failure(status: 400) }
            #endif
            guard Set(message.keys) == base.union(["profile"]) else { throw KelpieUOASession.Failure(status: 400) }
            let profile = try Self.localProfile(message["profile"])
            try await openLocal(subject: profile.subject, binding: profile.binding, accountLabel: profile.label,
                                present: action == "openLocal")
        case "open", "session", "authorize":
            guard Set(message.keys) == base.union(["grant"]), let grant = message["grant"] as? [String: Any] else {
                throw KelpieUOASession.Failure(status: 400)
            }
            let replacement = try NessieKelpieGrant.decode(JSONSerialization.data(withJSONObject: grant))
            try await accept(replacement, action: action, requestID: requestID)
        case "deauthorize":
            guard Set(message.keys) == base else { throw KelpieUOASession.Failure(status: 400) }
            provider?.deauthorize()
        case "retire":
            guard Set(message.keys) == base else { throw KelpieUOASession.Failure(status: 400) }
            retire()
        case "reject":
            guard Set(message.keys) == base.union(["status"]), let status = message["status"] as? Int,
                  (400...599).contains(status) else { throw KelpieUOASession.Failure(status: 400) }
            provider?.reject(requestID: requestID, status: status)
        default: throw KelpieUOASession.Failure(status: 400)
        }
        if ["open", "openLocal", "prepareLocal"].contains(action), let browser, let provider {
            emit(["protocolVersion": 1, "nonce": nonce.uuidString.lowercased(),
                  "requestId": request, "session": provider.sessionID,
                  "action": "connection", "installationId": browser.connectionInstallationID])
        }
    }

    private func accept(_ grant: NessieKelpieGrant, action: String, requestID: UUID) async throws {
        if action == "open" { try await open(grant); return }
        guard let provider else { throw KelpieUOASession.Failure(status: 401) }
        if action == "session" { try await provider.accept(grant, requestID: requestID) } else {
            try await provider.updateFromHost(grant)
        }
    }

    private struct LocalProfile {
        let subject: String
        let binding: String
        let label: String?
    }

    private static func localProfile(_ value: Any?) throws -> LocalProfile {
        guard let profile = value as? [String: String], Set(profile.keys).isSubset(of: ["subject", "session", "accountLabel"]),
              let subject = profile["subject"], !subject.isEmpty, subject.utf8.count <= 256,
              profile["accountLabel"].map({ !$0.isEmpty && $0.utf8.count <= 512 }) ?? true,
              let binding = profile["session"], binding.utf8.count == 64,
              binding.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else {
            throw KelpieUOASession.Failure(status: 400)
        }
        return LocalProfile(subject: subject, binding: binding, label: profile["accountLabel"])
    }

    /// Returning to Nessie retains tabs while pausing browser automation.
    func hide() { presentation.hide() }

    /// Releases a hidden embedded browser runtime under backgrounding or memory pressure after saving tabs.
    func suspendForMemoryPressure(background: Bool) {
        guard let browser, !presentation.isVisible else { return }
        #if os(iOS)
        browser.setScenePhase(.background)
        #elseif os(macOS)
        browser.setForeground(false)
        #endif
        presentation.close()
        browser.close()
        self.browser = nil
    }

    func retire() {
        generation = UUID()
        provider?.retire()
        presentation.close()
        browser?.close()
        browser = nil
        provider = nil
    }

    private func openLocal(subject: String, binding: String, accountLabel: String?, present: Bool) async throws {
        if let provider, let browser, provider.subject == subject, provider.localBinding == binding {
            let attempt = generation
            if present { try await presentation.show(browser) }
            guard generation == attempt else { throw KelpieUOASession.Failure(status: 401) }
            return
        }
        retire()
        let attempt = generation
        let provider = NessieKelpieSession(subject: subject, binding: binding, accountLabel: accountLabel,
                                          transport: transportFactory()) { [weak self] action, requestID, session in
            guard let self, self.generation == attempt else { return }
            self.emit(["protocolVersion": 1, "nonce": self.nonce.uuidString.lowercased(),
                       "requestId": requestID.uuidString.lowercased(), "session": session, "action": action.rawValue])
        }
        self.provider = provider
        do {
            try await KelpieBrowserProfile.activate(issuer: NessieKelpieGrant.issuer, subject: subject)
            guard generation == attempt else { throw KelpieUOASession.Failure(status: 401) }
            let browser = KelpieBrowserSession(uoaSession: provider.uoaSession, localControlEnabled: false)
            self.browser = browser
            #if os(macOS)
            browser.setWindowPresentation { [weak self, weak browser] in
                guard let self, let browser, self.generation == attempt,
                      self.provider?.grant?.subject == subject else { throw KelpieUOASession.Failure(status: 401) }
                try await self.presentation.show(browser)
            }
            browser.setForeground(false)
            browser.start()
            #endif
            if present { try await presentation.show(browser) }
            guard generation == attempt else { throw KelpieUOASession.Failure(status: 401) }
        } catch {
            if generation == attempt { retire() }
            throw error
        }
    }

    private func open(_ grant: NessieKelpieGrant) async throws {
        if let provider, let browser, provider.subject == grant.subject {
            try await provider.updateFromHost(grant)
            let attempt = generation
            try await presentation.show(browser)
            guard generation == attempt else { throw KelpieUOASession.Failure(status: 401) }
            return
        }
        retire()
        let attempt = generation
        let provider = NessieKelpieSession(grant: grant, transport: transportFactory()) { [weak self] action, requestID, session in
            guard let self, self.generation == attempt else { return }
            self.emit(["protocolVersion": 1, "nonce": self.nonce.uuidString.lowercased(),
                       "requestId": requestID.uuidString.lowercased(), "session": session, "action": action.rawValue])
        }
        self.provider = provider
        do {
            try await provider.verifyOwner()
            guard generation == attempt else { throw KelpieUOASession.Failure(status: 401) }
            try await KelpieBrowserProfile.activate(issuer: grant.issuer, subject: grant.subject)
            guard generation == attempt else { throw KelpieUOASession.Failure(status: 401) }
        } catch {
            if generation == attempt { retire() }
            throw error
        }
        let browser = KelpieBrowserSession(uoaSession: provider.uoaSession, localControlEnabled: false)
        self.browser = browser
        do {
            try await presentation.show(browser)
            guard generation == attempt else { throw KelpieUOASession.Failure(status: 401) }
        } catch {
            if generation == attempt { retire() }
            throw error
        }
    }
}
