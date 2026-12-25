import AVFoundation
import Foundation

/// One Gemini credential, whatever minted it.
struct GeminiCredential {
    let accessToken: String
    let websocketUrl: String
    let model: String
    let expiresAt: Date
}

/// What the server decided this call sounds like and may do.
///
/// All of it comes from `POST /api/v1/messaging/voice/sessions`: the voice is the agent's,
/// the instruction is assembled server-side, the declarations are the assembled
/// toolset, and the seed is a role-preserving slice of the DM. Nothing here is
/// a client choice.
struct GeminiSetup {
    let voiceName: String
    let systemInstruction: String
    let functionDeclarations: [Any]
    let seedTurns: [VoiceSeedTurn]
}

/// The Gemini Live protocol client, ported from Coder's iOS implementation.
///
/// Audio flows device↔Google; Nessie is only the broker that minted the
/// credential. The socket lifecycle, the 16 kHz capture / 24 kHz playback
/// pipeline, session resumption, credential rotation and per-turn usage
/// snapshots are the parts worth taking verbatim — the credential source is
/// what changed, from Ledger directly to the Nessie voice routes.
final class GeminiLiveClient: NSObject, URLSessionWebSocketDelegate, VoiceLiveClient {
    enum Event {
        case connected
        case status(String)
        case userTranscript(String)
        case assistantTranscript(String)
        case modelSpeakingChanged(Bool)
        case turnComplete
        case usage([String: Any])
        /// The next credential was refused for want of credits; this one runs until the date.
        case creditsExhausted(Date)
        /// The credential that was refused has since been renewed.
        case credentialRenewed
        case failed(String, VoiceCallFault?)
        case disconnected
    }

    /// Mints the next credential. Called at connect and again at each rotation,
    /// so the client never learns where credentials come from.
    typealias CredentialProvider = (_ isRotation: Bool) async throws -> GeminiCredential
    /// Executes one tool call and answers with the value sent back to Gemini.
    /// The provider's call id travels with it: the server claims
    /// `(voiceSessionId, providerCallId)` so a retried call replays its cached
    /// result instead of running twice.
    typealias ToolHandler = (
        _ providerCallId: String,
        _ name: String,
        _ arguments: [String: Any]
    ) async -> Any

    var setup: GeminiSetup
    let credentialProvider: CredentialProvider
    let toolHandler: ToolHandler
    var onEvent: ((Event) -> Void)?

    // Socket state, guarded by `messageStateLock`.
    // Frame dispatch and socket replacement call other operations on the same state.
    let messageStateLock = NSRecursiveLock()
    var socketTask: URLSessionWebSocketTask?
    var urlSession: URLSession?
    var liveModel = ""
    var accessToken = ""
    var websocketUrl = ""
    var credentialExpiresAt: Date?
    var sessionResumptionHandle: String?
    var reconnectTask: Task<Void, Never>?
    var replacementSetupTask: Task<Void, Never>?
    var credentialRotationTask: Task<Void, Never>?
    var reconnectAttempt = 0
    var isRotatingCredential = false
    var isEndingForCredits = false
    var isStopping = false
    var didNotifyDisconnected = false
    var didNotifyConnected = false
    var didSeedContext = false
    var isSocketOpen = false
    var isReadyForRealtimeInput = false
    var catalogReloadPending = false
    var toolResponsesInFlight = 0
    var resumableAfterToolResponses = true
    var isModelSpeaking = false
    var isHeld = false

    let audio = VoiceAudioPipeline()

    init(
        setup: GeminiSetup,
        credentialProvider: @escaping CredentialProvider,
        toolHandler: @escaping ToolHandler
    ) {
        self.setup = setup
        self.credentialProvider = credentialProvider
        self.toolHandler = toolHandler
        super.init()
        audio.isReady = { [weak self] in self?.isReadyForRealtimeInput == true }
        audio.onAudio = { [weak self] data in
            self?.sendRealtimeInput([
                "audio": ["mimeType": "audio/pcm;rate=16000", "data": data.base64EncodedString()]
            ])
        }
        audio.onStatus = { [weak self] reason in self?.emitStatus(reason) }
        audio.onFailure = { [weak self] error in
            self?.onEvent?(.failed("The call audio stopped.", .unexpected(error, during: .audio)))
        }
    }

    /// Opens the socket and waits for `setupComplete`.
    ///
    /// Deliberately does **not** start audio: CallKit owns the audio session,
    /// and it activates one only after the call itself is connected. Starting
    /// capture here would fight the system for a session it has not handed over.
    func connect(onEvent: @escaping (Event) -> Void) async throws {
        self.onEvent = onEvent
        resetForConnect()

        let credential = try await credentialProvider(false)
        guard !isStopping else { throw CancellationError() }
        apply(credential)
        audio.observeRouteChanges()
        connectWebSocket(accessToken: credential.accessToken)
        scheduleCredentialRotation()

        // Google answers `setupComplete` within a second on a healthy socket;
        // a socket that opens and then says nothing is the binary-frame class of
        // bug, which must fail loudly rather than sit on "Connecting…".
        let deadline = Date().addingTimeInterval(20)
        while !isReadyForRealtimeInput, !isStopping, Date() < deadline {
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        guard isReadyForRealtimeInput else {
            throw GeminiLiveError.setupTimedOut
        }
    }

    func stop() async {
        let (taskToCancel, sessionToCancel) = messageStateLock.withLock {
            isStopping = true
            let task = socketTask
            socketTask = nil
            let session = urlSession
            urlSession = nil
            reconnectTask?.cancel()
            reconnectTask = nil
            replacementSetupTask?.cancel()
            replacementSetupTask = nil
            return (task, session)
        }

        credentialRotationTask?.cancel()
        credentialRotationTask = nil
        isRotatingCredential = false
        audio.shutDown()
        isSocketOpen = false
        isReadyForRealtimeInput = false
        isModelSpeaking = false
        taskToCancel?.cancel(with: .goingAway, reason: nil)
        sessionToCancel?.invalidateAndCancel()
        accessToken = ""
        credentialExpiresAt = nil
        sessionResumptionHandle = nil
        if !didNotifyDisconnected {
            didNotifyDisconnected = true
            onEvent?(.disconnected)
        }
    }

    /// Starts I/O after CallKit activates its `AVAudioSession`.
    func activateAudio() throws {
        guard !isStopping else { return }
        try audio.activate()
    }

    /// Stops I/O but leaves the socket connected, so a CallKit reactivation
    /// continues the same conversation rather than starting a second one.
    func deactivateAudio() {
        audio.deactivate()
    }

    func setInputMuted(_ isMuted: Bool) {
        audio.setInputMuted(isMuted)
    }

    func setHeld(_ held: Bool) {
        guard isHeld != held else { return }
        isHeld = held
        audio.setHeld(held)
        if held { isModelSpeaking = false }
        emitStatus(held ? "Call on hold" : "Call resumed")
    }

    /// Speaks a line the app produced rather than the person — an assistant
    /// reply that arrived after a hand-off, read out in the model's own voice.
    func speak(_ text: String) {
        guard isSocketOpen else { return }
        sendRealtimeInput(["text": text])
    }

    private func resetForConnect() {
        audio.reset()
        didNotifyConnected = false
        didNotifyDisconnected = false
        didSeedContext = false
        isSocketOpen = false
        isReadyForRealtimeInput = false
        isModelSpeaking = false
        isHeld = false
        accessToken = ""
        credentialExpiresAt = nil
        sessionResumptionHandle = nil
        reconnectTask?.cancel()
        reconnectTask = nil
        replacementSetupTask?.cancel()
        replacementSetupTask = nil
        credentialRotationTask?.cancel()
        credentialRotationTask = nil
        reconnectAttempt = 0
        isRotatingCredential = false
        isEndingForCredits = false
        isStopping = false
    }

    func apply(_ credential: GeminiCredential) {
        accessToken = credential.accessToken
        websocketUrl = credential.websocketUrl
        credentialExpiresAt = credential.expiresAt
        liveModel = credential.model.hasPrefix("models/")
            ? credential.model
            : "models/\(credential.model)"
    }
}

enum GeminiLiveError: LocalizedError {
    case setupTimedOut

    var errorDescription: String? {
        "The voice service did not finish connecting."
    }
}
