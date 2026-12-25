import Foundation

extension VoiceCallSession {
    /// Makes the offer before Nessie is asked for a call. A phone that cannot make one still places the calls of
    /// the other providers.
    func prepareOpenAi() async -> (client: OpenAiLiveClient, offer: String?) {
        let live = OpenAiLiveClient(
            renewLease: { [weak self] offer in
                guard let self else { throw CancellationError() }
                return try await self.renewOpenAi(offer: offer)
            },
            onEvent: { [weak self] event in
                Task { @MainActor [weak self] in self?.handle(event) }
            })
        do {
            return (live, try await live.prepare())
        } catch {
            VoiceLog.failure("a WebRTC offer could not be made")
            return (live, nil)
        }
    }

    /// OpenAI listens and speaks over WebRTC; what it cannot answer itself comes back through the agent's run.
    func connectOpenAi(_ session: VoiceSessionCredential, over live: OpenAiLiveClient) async throws {
        client = live
        openAiLease = (session.ledgerSessionId, session.model)
        await record?.open()
        try await live.connect(Self.lease(session.sdpAnswer, expiresAt: session.expiresAt))
    }

    private func renewOpenAi(offer: String) async throws -> OpenAiLiveClient.Lease {
        guard let session = credential else { throw NessieVoiceApiError.notProvisioned }
        let renewed = try await api.rotateSession(session.voiceSessionId, offer: offer)
        let lease = try Self.lease(renewed.sdpAnswer, expiresAt: renewed.expiresAt)
        openAiLease = (renewed.ledgerSessionId, renewed.model)
        return lease
    }

    private static func lease(_ answer: String?, expiresAt: String) throws -> OpenAiLiveClient.Lease {
        guard let answer, !answer.isEmpty else { throw NessieVoiceApiError.malformedResponse }
        return OpenAiLiveClient.Lease(
            answer: answer, expiresAt: VoiceDate.parse(expiresAt) ?? Date().addingTimeInterval(1_800))
    }

    private func handle(_ event: OpenAiLiveClient.Event) {
        guard !isTearingDown, credential != nil else { return }
        switch event {
        case .live(let spoken):
            handle(spoken)
        case .creditsExhausted(let expiry):
            endForCredits(expiring: expiry)
        case .renewed:
            cancelCreditEnding()
        case .ended(let fault):
            if creditEnding != nil { return hangUpForCredits() }
            onSessionEnded?(.failed("The voice connection ended. Start a new call to reconnect.", fault: fault))
        }
    }

    private func handle(_ event: OpenAiLiveEvent) {
        let turn = collector.apply(event, atMs: elapsedMs())
        liveAssistantText = collector.liveAssistantText
        if let speaking = turn.assistantSpeaking { assistantSpeaking = speaking }
        if turn.finishedLine { sendRecord() }
        switch event {
        case .delegation(let id):
            Task { [weak self] in await self?.answer(delegation: id) }
        case .usage(let seconds, let standbySeconds):
            guard let lease = openAiLease, let record else { return }
            Task {
                await record.report(seconds: seconds, standbySeconds: standbySeconds,
                                    ledgerSessionId: lease.ledgerSessionId, model: lease.model)
            }
        default:
            break
        }
        onChange?()
    }

    /// Nessie reads what was said from the record, so the lines go first.
    private func answer(delegation id: String) async {
        guard let record else { return }
        await recordSent()
        let words: String
        do {
            words = try await record.handOff(id, offsetMs: elapsedMs())
        } catch is CancellationError {
            return
        } catch {
            VoiceLog.failure("a hand-off was not answered")
            words = VoiceHandOffError.words(for: error)
        }
        (client as? OpenAiLiveClient)?.speak(words, delegation: id)
    }
}
