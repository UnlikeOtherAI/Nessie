import AVFoundation
import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// One Nessie voice call, on the platform side of the seam.
///
/// CallKit owns the call and the audio session; this owns the credential, the
/// provider's connection, the usage relay and the transcript. `connect()` deliberately
/// starts no I/O — audio begins only when the platform says the call is active,
/// which is the property that lets Android reuse everything here unchanged.
@MainActor
final class VoiceCallSession: AgentCallSession {
    var onSessionEnded: ((AgentCallEndReason) -> Void)?
    /// Fired on every observable change, so the controller can mirror it.
    var onChange: (() -> Void)?

    private(set) var agentName: String?
    private(set) var startedAt: Date?
    var liveAssistantText = ""
    var transcript: [VoiceCallLine] {
        let heard = hearing.trimmingCharacters(in: .whitespacesAndNewlines)
        return collector.recent(50) + (heard.isEmpty ? [] : [VoiceCallLine(mine: true, text: heard)])
    }
    var assistantSpeaking = false
    /// What a Fish call is still hearing; it is not part of the record until the turn is committed.
    var hearing = ""
    private(set) var usagePersistenceProblem: VoiceCallError?
    var creditEnding: Task<Void, Never>?
    var creditBeeps: AVAudioPlayer?
    var endedForCredits = false

    /// Reachable from the tools extension, which lives in its own file.
    let api: NessieVoiceApi
    private(set) var credential: VoiceSessionCredential?
    private(set) var handoff: VoiceAssistantHandoff?
    var client: (any VoiceLiveClient)?
    var gemini: GeminiLiveClient? { client as? GeminiLiveClient }
    var catalogRevision: String?
    var catalogSequence = 0
    let collector = VoiceTranscriptCollector()
    private var usage: VoiceUsageRelay?
    private(set) var record: VoiceTranscriptStream?
    /// An OpenAI call's current Ledger session; it changes when the call is renewed.
    var openAiLease: (ledgerSessionId: String, model: String)?
    /// Keeps the batches in the order the turns ended.
    private var recordChain: Task<Void, Never>?
    private(set) var connectionFault: VoiceCallFault = .audio
    private var toolCallCount = 0
    var isTearingDown = false
    /// The platform activated audio before there was anything to activate.
    private var missedAudioActivation = false
    /// Chains usage snapshots so they reach the relay in the order Google sent
    /// them. Independent tasks are not ordered, and the relay stamps a sequence
    /// number at send time — so unchained, a later snapshot can be filed under
    /// an earlier sequence and the server would treat the older one as a replay.
    private var usageChain: Task<Void, Never>?

    init(api: NessieVoiceApi, agentName: String?) {
        self.api = api
        self.agentName = agentName
    }

    // MARK: - AgentCallSession

    func connect() async throws {
        // Prove the local audio path before minting. The voice credential is
        // one-use and holds a daily budget reservation, so an audio failure
        // after minting wastes one until it expires.
        try VoiceAudioPipeline.configureAudioSession()
        guard await VoiceAudioPipeline.requestMicrophoneAccess() else {
            throw VoiceCallError.microphoneDenied
        }

        connectionFault = .connection
        // Nessie picks the provider from the agent's voice. An OpenAI call needs this phone's offer at once.
        let (openAi, offer) = await prepareOpenAi()
        let session: VoiceSessionCredential
        do {
            session = try await api.startSession(offer: offer)
        } catch {
            openAi.discard()
            throw error
        }
        if !session.isOpenAi { openAi.discard() }
        credential = session
        catalogRevision = session.catalogRevision
        catalogSequence = session.catalogSequence
        agentName = session.agentName
        onChange?()

        let relay = VoiceUsageRelay(api: api, installationId: await api.installationId,
                                    voiceSessionId: session.voiceSessionId,
                                    ledgerSessionId: session.ledgerSessionId, model: session.model,
                                    reportsUsage: !session.isFish && !session.isOpenAi)
        usage = relay
        record = VoiceTranscriptStream(api: api, voiceSessionId: session.voiceSessionId)
        await relay.retryPending()
        if await relay.hasPersistenceFailure() {
            usagePersistenceProblem = .usageOutboxUnreadable
            throw VoiceCallError.usageOutboxUnreadable
        }
        handoff = VoiceAssistantHandoff(api: api, voiceSessionId: session.voiceSessionId)

        if session.isOpenAi {
            try await connectOpenAi(session, over: openAi)
        } else if session.isFish {
            try await connectFish(session)
        } else {
            try await connectGemini(session)
        }

        startedAt = Date()
        if missedAudioActivation {
            missedAudioActivation = false
            connectionFault = .audio
            try client?.activateAudio()
        }
        onChange?()
    }

    private func connectGemini(_ session: VoiceSessionCredential) async throws {
        let live = GeminiLiveClient(
            setup: GeminiSetup(
                voiceName: session.voiceName,
                systemInstruction: session.systemInstruction,
                functionDeclarations: session.functionDeclarations.map(\.foundationValue),
                seedTurns: session.seedTurns
            ),
            credentialProvider: { [weak self] isRotation in
                guard let self else { throw CancellationError() }
                return try await self.mintCredential(isRotation: isRotation)
            },
            toolHandler: { [weak self] providerCallId, name, arguments in
                guard let self else { return ["ok": false, "error": "The call ended."] }
                return await self.runTool(
                    providerCallId: providerCallId,
                    name: name,
                    arguments: arguments
                )
            }
        )
        client = live

        try await live.connect { [weak self] event in
            Task { @MainActor [weak self] in self?.handle(event) }
        }
    }

    func activateAudio() throws {
        guard let client else {
            // `connect()` runs a permission prompt and a network round trip
            // before the client exists, and `didActivate` is the only caller
            // of this. Dropping it there would leave a connected call with no
            // audio in either direction and nothing to re-arm it.
            missedAudioActivation = true
            return
        }
        try client.activateAudio()
    }

    func deactivateAudio() {
        client?.deactivateAudio()
    }

    func setInputMuted(_ isMuted: Bool) {
        client?.setInputMuted(isMuted)
    }

    func setHeld(_ isHeld: Bool) {
        client?.setHeld(isHeld)
    }

    func disconnectCall() async {
        guard !isTearingDown else { return }
        isTearingDown = true
        // The call is over, so the audio background mode that kept this process
        // alive is gone the moment CallKit lets go — and the transcript still
        // has to be delivered. It is the one artefact of a call nothing else
        // can reconstruct: only the client heard the audio. This buys the few
        // seconds the final usage report and the record need.
        let backgroundTask = beginBackgroundWork()
        defer { endBackgroundWork(backgroundTask) }
        // Stopping the client emits `.disconnected`. Left wired, that re-enters the coordinator
        // during its own teardown: a second `reportCall(endedAt:)` on a call
        // already reported, and a `clearCallState(error: nil)` that wipes the
        // real failure reason before it reaches anyone.
        onSessionEnded = nil
        cancelCreditEnding()
        creditBeeps = nil
        await handoff?.stop()
        handoff = nil

        let elapsed = elapsedMs()
        collector.finalise(atMs: elapsed)
        await client?.stop()
        client = nil

        if let session = credential {
            // Drain what is queued before closing the Ledger session, or the
            // completion marker races the last turn's spend.
            await usageChain?.value
            usageChain = nil
            let endedFor = endedForCredits ? "credits_exhausted" : nil
            await recordChain?.value
            recordChain = nil
            await record?.finish(collector.lines, durationMs: elapsed, endedFor: endedFor)
            if session.isOpenAi { await record?.end(durationMs: elapsed) }
            // What Nessie has not said it holds is kept on the device and delivered as the last batch.
            let accepted = await record?.accepted ?? 0
            let batched = await record?.batched ?? false
            let complete = await record?.complete ?? false
            await usage?.finish(lines: Array(collector.lines.dropFirst(accepted)), durationMs: elapsed,
                                endedFor: endedFor, unfinished: batched && !complete)
            if await usage?.hasPersistenceFailure() == true {
                usagePersistenceProblem = .usageOutboxWriteFailed
                onChange?()
            }
            if collector.lines.isEmpty {
                do {
                    try await api.endSession(session.voiceSessionId)
                } catch { VoiceLog.failure("call end could not be delivered") }
            }
        }
        await record?.close()
        record = nil
        usage = nil
        credential = nil
        openAiLease = nil
        catalogRevision = nil
        catalogSequence = 0
        startedAt = nil
        liveAssistantText = ""
        hearing = ""
        assistantSpeaking = false
        toolCallCount = 0
        missedAudioActivation = false
        endedForCredits = false
        isTearingDown = false
        onChange?()
    }

    // MARK: - Internals

    private func mintCredential(isRotation: Bool) async throws -> GeminiCredential {
        guard let session = credential else { throw NessieVoiceApiError.notProvisioned }
        if !isRotation {
            return GeminiCredential(
                accessToken: session.accessToken,
                websocketUrl: session.websocketUrl,
                model: session.model,
                expiresAt: VoiceDate.parse(session.expiresAt) ?? Date().addingTimeInterval(1_800)
            )
        }
        // One call is one voice session across N Google credentials, so
        // rotation keeps the usage stream and the single transcript slot
        // attached to this call rather than starting a second one.
        let rotated = try await api.rotateSession(session.voiceSessionId)
        await usage?.rotate(ledgerSessionId: rotated.ledgerSessionId, model: rotated.model)
        if rotated.catalogSequence >= catalogSequence {
            catalogSequence = rotated.catalogSequence
            if rotated.catalogRevision != catalogRevision {
                catalogRevision = rotated.catalogRevision
                gemini?.applyCatalogDeclarations(rotated.functionDeclarations.map(\.foundationValue))
            }
        }
        return GeminiCredential(
            accessToken: rotated.accessToken,
            websocketUrl: rotated.websocketUrl,
            model: rotated.model,
            expiresAt: VoiceDate.parse(rotated.expiresAt) ?? Date().addingTimeInterval(1_800)
        )
    }

    private func handle(_ event: GeminiLiveClient.Event) {
        switch event {
        case .connected, .status:
            break
        case .userTranscript(let text):
            collector.appendUser(text)
            onChange?()
        case .assistantTranscript(let text):
            collector.appendAssistant(text)
            liveAssistantText = collector.liveAssistantText
            onChange?()
        case .modelSpeakingChanged(let speaking):
            assistantSpeaking = speaking
            onChange?()
        case .turnComplete:
            collector.finalise(atMs: elapsedMs())
            liveAssistantText = ""
            sendRecord()
            onChange?()
        case .usage(let metadata):
            let relay = usage
            let previous = usageChain
            usageChain = Task {
                await previous?.value
                await relay?.record(metadata)
                if await relay?.hasPersistenceFailure() == true {
                    // Full local storage is the person's to fix, not an app fault to report.
                    let problem = VoiceCallError.usageOutboxWriteFailed
                    self.onSessionEnded?(.refused(problem.localizedDescription, code: problem.refusal))
                }
            }
        case .creditsExhausted(let expiry):
            endForCredits(expiring: expiry)
        case .credentialRenewed:
            cancelCreditEnding()
        case .failed(let message, let fault):
            // A socket Google closed while the call was running out is that ending, not a new fault.
            if creditEnding != nil { return hangUpForCredits() }
            onSessionEnded?(.failed(message, fault: fault))
        case .disconnected:
            if creditEnding != nil { return hangUpForCredits() }
            // A socket that closed for good after the call was up is the
            // conversation ending, not a failure to report as one.
            onSessionEnded?(.remoteEnded)
        }
    }

    /// Sends the lines finished since the last batch, in the order the turns ended.
    func sendRecord() {
        let finished = collector.lines
        let stream = record
        let previous = recordChain
        recordChain = Task {
            await previous?.value
            await stream?.send(finished)
        }
    }

    /// Waits until every line finished so far is on its way.
    func recordSent() async { await recordChain?.value }

    /// Records tool activity without enforcing the session's advisory target.
    func claimToolCall() {
        toolCallCount += 1
    }

    /// Reads out a line the app produced rather than the person — an assistant
    /// reply that arrived after a hand-off, in the model's own voice.
    func speak(_ text: String) {
        client?.speak(text)
    }

#if canImport(UIKit)
    private func beginBackgroundWork() -> UIBackgroundTaskIdentifier {
        UIApplication.shared.beginBackgroundTask(withName: "nessie.voice.call-record")
    }

    private func endBackgroundWork(_ identifier: UIBackgroundTaskIdentifier) {
        guard identifier != .invalid else { return }
        UIApplication.shared.endBackgroundTask(identifier)
    }
#else
    private func beginBackgroundWork() -> Int { 0 }
    private func endBackgroundWork(_ identifier: Int) {}
#endif

    func elapsedMs() -> Int {
        guard let startedAt else { return 0 }
        return max(0, Int(Date().timeIntervalSince(startedAt) * 1_000))
    }
}

enum VoiceCallError: LocalizedError {
    case usageOutboxUnreadable
    case usageOutboxWriteFailed
    case microphoneDenied

    var refusal: String {
        switch self {
        case .usageOutboxUnreadable: return VoiceRefusalCode.usageUnreadable
        case .usageOutboxWriteFailed: return VoiceRefusalCode.usageNotSaved
        case .microphoneDenied: return VoiceRefusalCode.microphoneDenied
        }
    }

    var errorDescription: String? {
        switch self {
        case .usageOutboxUnreadable:
            return "Saved call usage could not be read on this device. Restore storage before another call."
        case .usageOutboxWriteFailed:
            return "Call usage could not be saved on this device. Free storage before another call."
        case .microphoneDenied:
            return "Nessie needs the microphone to call your assistant. "
                + "Turn it on in Settings › Nessie."
        }
    }
}
