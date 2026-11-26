import Foundation
import KelpieBrowser

/// Owns only an ephemeral grant; Nessie's main document remains the session authority.
@MainActor
final class NessieKelpieSession {
    enum Action: String { case session, signIn, signOut }
    typealias HostRequest = (Action, UUID, String) -> Void

    private(set) var grant: NessieKelpieGrant?
    let subject: String
    let localBinding: String?
    private let accountLabel: String?
    var sessionID: String { localBinding ?? grant?.session ?? "" }
    private var retired = false
    private var epoch = UUID()
    private let transport: any NessieKelpieAccountTransport
    private let requestHost: HostRequest
    private var refreshTask: Task<NessieKelpieGrant, Error>?
    private var pending: (id: UUID, continuation: CheckedContinuation<NessieKelpieGrant, Error>)?
    private var timeout: Task<Void, Never>?

    lazy var uoaSession = KelpieUOASession(
        subject: grant?.subject,
        accountLabel: accountLabel ?? "UnlikeOtherAI",
        request: { [weak self] path, method, body, version in
            guard let self else { throw KelpieUOASession.Failure(status: 401) }
            return try await self.request(path, method: method, body: body, version: version)
        },
        settingsSocket: { [weak self] namespace, key in
            guard let self else { throw KelpieUOASession.Failure(status: 401) }
            let grant = try await self.currentGrant()
            return try self.transport.settingsSocket(namespace: namespace, key: key, grant: grant)
        },
        signIn: { [weak self] in self?.requestAccountAction(.signIn) },
        signOut: { [weak self] in self?.requestAccountAction(.signOut) }
    )

    init(grant: NessieKelpieGrant, transport: any NessieKelpieAccountTransport = NessieKelpieTransport(), requestHost: @escaping HostRequest) {
        self.transport = transport
        self.grant = grant
        subject = grant.subject
        localBinding = nil
        accountLabel = nil
        self.requestHost = requestHost
    }

    init(subject: String, binding: String, accountLabel: String? = nil,
         transport: any NessieKelpieAccountTransport, requestHost: @escaping HostRequest) {
        self.subject = subject
        localBinding = binding
        self.accountLabel = accountLabel
        self.transport = transport
        self.requestHost = requestHost
    }

    /// Only the containing app's validated main-document bridge calls this method.
    func accept(_ replacement: NessieKelpieGrant, requestID: UUID) async throws {
        guard !retired, let pending, pending.id == requestID,
              replacement.issuer == NessieKelpieGrant.issuer, replacement.subject == subject else {
            throw KelpieUOASession.Failure(status: 401)
        }
        try await verifyOwner(replacement)
        guard self.pending?.id == requestID else { throw KelpieUOASession.Failure(status: 401) }
        let changedProof = replacement.session != grant?.session
        grant = replacement
        self.pending = nil
        timeout?.cancel()
        timeout = nil
        if changedProof {
            epoch = UUID()
            uoaSession.update(subject: replacement.subject)
        }
        pending.continuation.resume(returning: replacement)
    }

    func updateFromHost(_ replacement: NessieKelpieGrant) async throws {
        guard !retired, replacement.issuer == NessieKelpieGrant.issuer, replacement.subject == subject else {
            throw KelpieUOASession.Failure(status: 401)
        }
        try await verifyOwner(replacement)
        let changedProof = replacement.session != grant?.session
        grant = replacement
        if changedProof {
            epoch = UUID()
            if let pending { reject(requestID: pending.id, status: 409) }
            uoaSession.update(subject: replacement.subject)
        }
    }

    func reject(requestID: UUID, status: Int) {
        guard let pending, pending.id == requestID else { return }
        self.pending = nil
        timeout?.cancel()
        timeout = nil
        pending.continuation.resume(throwing: KelpieUOASession.Failure(status: status))
        if (status == 401 || status == 403) && grant != nil { deauthorize() }
    }

    /// UOA authenticates the bearer before its asserted subject can select private local data.
    func verifyOwner() async throws {
        guard let grant else { throw KelpieUOASession.Failure(status: 401) }
        try await verifyOwner(grant)
    }

    private func verifyOwner(_ candidate: NessieKelpieGrant) async throws {
        guard !retired else { throw KelpieUOASession.Failure(status: 401) }
        let attempt = epoch
        let response = try await transport.request("/oauth/me", method: "GET", body: nil, version: nil, grant: candidate)
        struct Owner: Decodable { let sub: String }
        let owner = try JSONDecoder().decode(Owner.self, from: response.data)
        guard !retired, epoch == attempt, owner.sub == candidate.subject else { throw KelpieUOASession.Failure(status: 401) }
    }

    /// Removing remote authority leaves the local browser and its private files available.
    func deauthorize() {
        grant = nil
        epoch = UUID()
        if let pending { reject(requestID: pending.id, status: 401) }
        refreshTask?.cancel()
        refreshTask = nil
        uoaSession.update(subject: nil)
    }

    func retire() {
        guard !retired else { return }
        retired = true
        epoch = UUID()
        if let pending { reject(requestID: pending.id, status: 401) }
        refreshTask?.cancel()
        refreshTask = nil
        uoaSession.update(subject: nil)
        transport.close()
    }

    private func requestAccountAction(_ action: Action) {
        guard !retired else { return }
        requestHost(action, UUID(), sessionID)
    }

    private func currentGrant(force: Bool = false) async throws -> NessieKelpieGrant {
        guard !retired else { throw KelpieUOASession.Failure(status: 401) }
        if !force, let grant, grant.expiresAt / 1_000 > Date().timeIntervalSince1970 + 15 { return grant }
        if let refreshTask { return try await refreshTask.value }
        let refresh = Task<NessieKelpieGrant, Error> { [weak self] in
            guard let self else { throw KelpieUOASession.Failure(status: 401) }
            return try await withCheckedThrowingContinuation { continuation in
                let id = UUID()
                self.pending = (id, continuation)
                self.timeout = Task { [weak self] in
                    do { try await Task.sleep(nanoseconds: 15_000_000_000) } catch { return }
                    self?.reject(requestID: id, status: 504)
                }
                self.requestHost(.session, id, self.sessionID)
            }
        }
        refreshTask = refresh
        defer { refreshTask = nil }
        return try await refresh.value
    }

    private func request(_ path: String, method: String, body: Data?, version: String?) async throws -> KelpieUOASession.Response {
        let current = try await currentGrant()
        let attempt = epoch
        do {
            let result = try await transport.request(path, method: method, body: body, version: version, grant: current)
            guard !retired, epoch == attempt else { throw KelpieUOASession.Failure(status: 401) }
            return result
        } catch {
            guard !retired, epoch == attempt else { throw KelpieUOASession.Failure(status: 401) }
            // UOA rejects authorization before executing a write. Conflicts and outages reach Kelpie unchanged.
            guard let failure = error as? KelpieUOASession.Failure, failure.status == 401 else { throw error }
            let renewed = try await currentGrant(force: true)
            let renewedEpoch = epoch
            let result = try await transport.request(path, method: method, body: body, version: version, grant: renewed)
            guard !retired, epoch == renewedEpoch else { throw KelpieUOASession.Failure(status: 401) }
            return result
        }
    }
}
