import Combine
import Foundation

/// What the screens see of a call.
public struct VoiceCallSnapshot: Equatable {
    public var ownerKey: String? = nil
    public var phase: String
    public var muted: Bool
    public var error: String?
    public var fault: String? = nil
    /// Why Nessie or this device would not carry the call on; the app says it in the person's language.
    public var refusal: String? = nil
    public var agentName: String?
    public var startedAt: Double?
    public var liveAssistantText: String
    public var assistantSpeaking: Bool
    public var transcript: [VoiceCallLine] = []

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
}

/// The call, owned by the process: the CallKit call, the socket and the microphone go on while
/// screens come and go.
@MainActor
public final class VoiceCallController: ObservableObject {
    public static let shared = VoiceCallController()

    @Published public private(set) var liveSnapshot: VoiceCallSnapshot = .idle

    private var ownerKey: String?
    /// The session's generation that started the last call. A failure keeps it until the banner is closed.
    private var generation: String?
    /// The call's sign-in or team is over. It still has its words to deliver, and nobody sees it any more.
    private var retired = false
    private var coordinator: AgentCallCoordinator?
    private var session: VoiceCallSession?

    private init() {}

    public func start(provisioning: [String: Any]) async throws {
        guard let ownerKey = provisioning["ownerKey"] as? String, !ownerKey.isEmpty,
              let credential = Self.credential(from: provisioning) else {
            throw NessieVoiceApiError.notProvisioned
        }
        // The credential comes from the screen that starts the call. From here it is renewed below, because a
        // locked phone shows no screen.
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
        generation = provisioning["generation"] as? String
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

    /// A sign-in or a team ended, and its call with it, whichever screen started it. Whoever is here next sees
    /// neither the call nor its failure. Without a generation any call ends.
    public func retire(generation: String? = nil) {
        guard generation == nil || self.generation == generation else { return }
        setLiveSnapshot(.idle)
        guard let coordinator, !retired else { return }
        retired = true
        Task { await coordinator.retire() }
    }

    public func setMuted(_ muted: Bool, ownerKey: String) async {
        guard self.ownerKey == ownerKey else { return }
        try? await coordinator?.setMuted(muted)
    }

    public func dismissFailure() {
        if liveSnapshot.phase == "failed" { setLiveSnapshot(.idle) }
    }

    public func snapshot() -> VoiceCallSnapshot {
        guard let coordinator, let session else { return .idle }
        let phase: String
        switch coordinator.state {
        case .idle:
            phase = coordinator.lastError == nil && session.usagePersistenceProblem == nil ? "idle" : "failed"
        case .requesting, .connecting: phase = "connecting"
        case .active: phase = "live"
        case .held: phase = "held"
        case .ending: phase = "ending"
        }
        return VoiceCallSnapshot(
            ownerKey: ownerKey,
            phase: phase,
            muted: coordinator.isMuted,
            error: coordinator.lastError ?? session.usagePersistenceProblem?.localizedDescription,
            fault: coordinator.lastFault?.rawValue,
            refusal: coordinator.lastRefusal ?? session.usagePersistenceProblem?.refusal,
            agentName: session.agentName ?? coordinator.displayName,
            startedAt: session.startedAt.map { $0.timeIntervalSince1970 * 1_000 },
            liveAssistantText: session.liveAssistantText,
            assistantSpeaking: session.assistantSpeaking,
            transcript: session.transcript
        )
    }

    private func publish() {
        let snapshot = snapshot()
        setLiveSnapshot(retired ? .idle : snapshot)
        // The call is over and reported; drop the objects so the next call
        // starts clean rather than inheriting a finished coordinator.
        if snapshot.phase == "idle" || snapshot.phase == "failed" {
            teardown()
        }
    }

    private func teardown() {
        // The banner keeps showing a failure until the person closes it.
        if liveSnapshot.phase != "failed" { setLiveSnapshot(.idle) }
        session?.onChange = nil
        coordinator?.onChange = nil
        coordinator?.invalidate()
        ownerKey = nil
        retired = false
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
