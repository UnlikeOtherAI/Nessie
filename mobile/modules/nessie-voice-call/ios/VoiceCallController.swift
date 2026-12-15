import Combine
import Foundation

/// What the JS side and native UI see of a call.
public struct VoiceCallSnapshot: Equatable {
    public var ownerKey: String? = nil
    public var phase: String
    public var muted: Bool
    public var error: String?
    public var fault: String? = nil
    public var agentName: String?
    public var startedAt: Double?
    public var liveAssistantText: String
    public var assistantSpeaking: Bool

    public static let idle = VoiceCallSnapshot(
        phase: "idle",
        muted: false,
        error: nil,
        fault: nil,
        agentName: nil,
        startedAt: nil,
        liveAssistantText: "",
        assistantSpeaking: false
    )

    public var dictionary: [String: Any] {
        [
            "ownerKey": ownerKey as Any? ?? NSNull(),
            "phase": phase,
            "muted": muted,
            "error": error as Any? ?? NSNull(),
            "fault": fault as Any? ?? NSNull(),
            "agentName": agentName as Any? ?? NSNull(),
            "startedAt": startedAt as Any? ?? NSNull(),
            "liveAssistantText": liveAssistantText,
            "assistantSpeaking": assistantSpeaking
        ]
    }
}

/// The last published snapshot, readable off the main actor.
///
/// `getActiveCallState()` answers the shell's very first render, so it cannot
/// be asynchronous and must not block on the main queue — which is the queue
/// doing the rendering.
final class VoiceCallSnapshotBox: @unchecked Sendable {
    private let lock = NSLock()
    private var value: [String: Any] = VoiceCallSnapshot.idle.dictionary
    private var pendingFaults: [(id: String, code: String)] = []

    func read() -> [String: Any] { lock.withLock { value } }
    func write(_ next: VoiceCallSnapshot) {
        lock.withLock {
            value = next.dictionary
            if next.phase == "failed", let code = next.fault {
                pendingFaults.append((id: UUID().uuidString, code: code))
            }
        }
    }

    func readFaults() -> [[String: String]] {
        lock.withLock { pendingFaults.map { ["id": $0.id, "code": $0.code] } }
    }

    func acknowledgeFault(_ id: String) {
        lock.withLock { pendingFaults.removeAll { $0.id == id } }
    }
}

/// Deliberately outside the main-actor-isolated controller: the whole point of
/// the box is that it can be read from whichever thread asks.
private let latestVoiceCallSnapshot = VoiceCallSnapshotBox()

/// The call, owned by the process rather than by the Expo module instance.
///
/// This is what makes rehydration possible. A JS reload tears down the module
/// and every listener with it, but the CallKit call, the socket and the
/// microphone are all still running — so the call lives on a singleton the next
/// module instance can ask, rather than in the module that happened to start it.
@MainActor
public final class VoiceCallController: ObservableObject {
    public static let shared = VoiceCallController()

    @Published public private(set) var liveSnapshot: VoiceCallSnapshot = .idle

    /// Set by whichever module instance is currently alive.
    var onSnapshot: ((VoiceCallSnapshot) -> Void)?

    /// The state a freshly loaded JS bundle reads before it can subscribe.
    nonisolated static var currentSnapshot: [String: Any] { latestVoiceCallSnapshot.read() }
    nonisolated static var pendingFaults: [[String: String]] { latestVoiceCallSnapshot.readFaults() }

    nonisolated static func acknowledgeFault(_ id: String) { latestVoiceCallSnapshot.acknowledgeFault(id) }

    private var ownerKey: String?
    private var coordinator: AgentCallCoordinator?
    private var session: VoiceCallSession?

    private init() {}

    public func start(provisioning: [String: Any]) async throws {
        guard let ownerKey = provisioning["ownerKey"] as? String, !ownerKey.isEmpty,
              let credential = Self.credential(from: provisioning) else {
            throw NessieVoiceApiError.notProvisioned
        }
        // The WebView is the *initial* provisioning path only: from here the
        // native side renews the credential itself, because a locked phone has
        // no foreground WebView to ask.
        guard coordinator == nil else {
            throw AgentCallCoordinator.CoordinatorError.callAlreadyActive
        }

        let agentName = provisioning["agentName"] as? String ?? "Personal Assistant"
        let api = NessieVoiceApi(credential: credential)
        let session = VoiceCallSession(api: api, agentName: agentName)
        let coordinator = AgentCallCoordinator(session: session)
        session.onChange = { [weak self] in self?.publish() }
        coordinator.onChange = { [weak self] in self?.publish() }
        self.ownerKey = ownerKey
        self.session = session
        self.coordinator = coordinator

        do {
            try await coordinator.call(displayName: agentName)
        } catch {
            // CallKit transaction failure already published terminal state.
            return
        }
    }

    public func end(ownerKey: String) async {
        guard self.ownerKey == ownerKey else { return }
        try? await coordinator?.endCall()
    }

    public func setMuted(_ muted: Bool, ownerKey: String) async {
        guard self.ownerKey == ownerKey else { return }
        try? await coordinator?.setMuted(muted)
    }

    public func snapshot() -> VoiceCallSnapshot {
        guard let coordinator, let session else { return .idle }
        let phase: String
        switch coordinator.state {
        case .idle: phase = coordinator.lastError == nil && session.usagePersistenceError == nil ? "idle" : "failed"
        case .requesting, .connecting: phase = "connecting"
        case .active: phase = "live"
        case .held: phase = "held"
        case .ending: phase = "ending"
        }
        return VoiceCallSnapshot(
            ownerKey: ownerKey,
            phase: phase,
            muted: coordinator.isMuted,
            error: coordinator.lastError ?? session.usagePersistenceError,
            fault: coordinator.lastFault?.rawValue,
            agentName: session.agentName ?? coordinator.displayName,
            startedAt: session.startedAt.map { $0.timeIntervalSince1970 * 1_000 },
            liveAssistantText: session.liveAssistantText,
            assistantSpeaking: session.assistantSpeaking
        )
    }

    private func publish() {
        let snapshot = snapshot()
        latestVoiceCallSnapshot.write(snapshot.dictionary)
        setLiveSnapshot(snapshot)
        onSnapshot?(snapshot)
        // The call is over and reported; drop the objects so the next call
        // starts clean rather than inheriting a finished coordinator.
        if snapshot.phase == "idle" || snapshot.phase == "failed" {
            teardown()
        }
    }

    private func teardown() {
        // The failure has already gone out as an event by the time this runs.
        // What a *later* reader must see is that there is no call, so the box
        // goes back to idle rather than keeping a stale error alive.
        latestVoiceCallSnapshot.write(VoiceCallSnapshot.idle.dictionary)
        setLiveSnapshot(.idle)
        session?.onChange = nil
        coordinator?.onChange = nil
        ownerKey = nil
        session = nil
        coordinator = nil
    }

    private func setLiveSnapshot(_ next: VoiceCallSnapshot) {
        if Thread.isMainThread {
            liveSnapshot = next
        } else {
            DispatchQueue.main.async { [weak self] in
                self?.liveSnapshot = next
            }
        }
    }

    private static func credential(from provisioning: [String: Any]) -> VoiceDeviceCredential? {
        guard let token = provisioning["token"] as? String,
              let installationId = provisioning["installationId"] as? String,
              let apiBaseUrl = provisioning["apiBaseUrl"] as? String,
              let expiresAt = (provisioning["tokenExpiresAt"] as? String).flatMap(VoiceDate.parse),
              let refreshAfter = (provisioning["refreshAfter"] as? String).flatMap(VoiceDate.parse)
        else {
            return nil
        }
        return VoiceDeviceCredential(
            token: token,
            expiresAt: expiresAt,
            refreshAfter: refreshAfter,
            installationId: installationId,
            apiBaseUrl: apiBaseUrl.hasSuffix("/") ? String(apiBaseUrl.dropLast()) : apiBaseUrl,
            agentId: provisioning["agentId"] as? String,
            threadId: provisioning["threadId"] as? String
        )
    }
}
