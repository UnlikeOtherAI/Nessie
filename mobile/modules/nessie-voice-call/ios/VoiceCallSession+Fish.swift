import Foundation

extension VoiceCallSession {
    /// Opens a Fish call. Fish listens and speaks; each finished turn is handed to the agent's ordinary run and
    /// its answer is read back.
    func connectFish(_ session: VoiceSessionCredential) async throws {
        let live = try FishLiveClient(token: session.accessToken, voiceName: session.voiceName)
        client = live
        try await live.connect { [weak self] event in
            Task { @MainActor [weak self] in self?.handle(event) }
        }
    }

    private func handle(_ event: FishLiveClient.Event) {
        switch event {
        case .hearing(let text):
            hearing = text
        case .turn(let id, let text):
            hearing = ""
            collector.replaceUser(text)
            collector.finaliseUser(atMs: elapsedMs())
            sendRecord()
            Task { [weak self] in await self?.answer(turn: id, text: text) }
        case .speaking(let speaking):
            assistantSpeaking = speaking
        case .replied(let heard):
            if let heard { collector.replaceAssistant(heard) }
            collector.finalise(atMs: elapsedMs())
            assistantSpeaking = false
            sendRecord()
        case .ended:
            return lose()
        }
        onChange?()
    }

    private func answer(turn: String, text: String) async {
        guard let handoff, let session = credential else { return }
        do {
            try await handoff.dispatch(text, providerCallId: "\(session.voiceSessionId):\(turn)") { [weak self] reply in
                Task { @MainActor [weak self] in self?.speak(reply) }
            }
        } catch {
            VoiceLog.failure("a call turn could not be delivered")
            if !isTearingDown { lose() }
        }
    }

    private func lose() {
        onSessionEnded?(.failed("The voice connection ended. Start a new call to reconnect.", fault: nil))
    }
}
