import AVFoundation
import Foundation

/// A call whose next credential Nessie refused for want of credits carries on until the current one runs
/// out, as the web does (`admin/src/facades/voice/voice-credit-ending.ts`): three beeps a minute before,
/// one more renewal, a goodbye the model says in the call's own language, then the app hangs up.
enum VoiceCreditEnding {
    static let refusalCode = "VOICE_CREDITS_EXHAUSTED"
    static let warningLead: TimeInterval = 60
    static let retryLead: TimeInterval = 35
    static let farewellLead: TimeInterval = 20
    static let hangUpLead: TimeInterval = 3

    /// Handed to the model as an instruction; it chooses the words and the language.
    static let farewellNotice = "Notice from Nessie, not from the person: the organisation paying for"
        + " this call has run out of credits, so the call ends in a few seconds. Tell the person this briefly,"
        + " in the language you have been speaking with them, and say goodbye. Do not start anything new."

    static func refused(_ error: Error) -> Bool {
        if case .http(_, let code, _)? = error as? NessieVoiceApiError { return code == refusalCode }
        return false
    }

    /// Three short 880 Hz beeps as a WAV file; the call's own audio keeps playing.
    static func beeps() -> Data {
        let rate = 24_000
        let ramp = 0.01
        let beep = 0.18
        let samples = (0..<Int(Double(rate) * 0.9)).map { frame -> Int16 in
            let time = Double(frame) / Double(rate)
            let within = time.truncatingRemainder(dividingBy: 0.34)
            guard time < 3 * 0.34, within < beep else { return 0 }
            let gain = 0.2 * min(1, within / ramp, (beep - within) / ramp)
            return Int16(sin(2 * .pi * 880 * time) * gain * Double(Int16.max))
        }
        var data = Data()
        func text(_ value: String) { data.append(contentsOf: value.utf8) }
        func word(_ value: Int) { withUnsafeBytes(of: UInt32(value).littleEndian) { data.append(contentsOf: $0) } }
        func half(_ value: Int) { withUnsafeBytes(of: UInt16(value).littleEndian) { data.append(contentsOf: $0) } }
        text("RIFF")
        word(36 + samples.count * 2)
        text("WAVE")
        text("fmt ")
        word(16)
        half(1)
        half(1)
        word(rate)
        word(rate * 2)
        half(2)
        half(16)
        text("data")
        word(samples.count * 2)
        for sample in samples {
            withUnsafeBytes(of: sample.littleEndian) { data.append(contentsOf: $0) }
        }
        return data
    }
}

extension VoiceCallSession {
    /// Until the current credential runs out the call goes on.
    func endForCredits(expiring expiry: Date) {
        guard creditEnding == nil, !isTearingDown else { return }
        creditEnding = Task { [weak self] in
            do {
                try await Self.sleep(until: expiry.addingTimeInterval(-VoiceCreditEnding.warningLead))
                self?.playCreditBeeps()
                try await Self.sleep(until: expiry.addingTimeInterval(-VoiceCreditEnding.retryLead))
                self?.askForCreditsAgain()
                try await Self.sleep(until: expiry.addingTimeInterval(-VoiceCreditEnding.farewellLead))
                self?.speak(VoiceCreditEnding.farewellNotice)
                try await Self.sleep(until: expiry.addingTimeInterval(-VoiceCreditEnding.hangUpLead))
                self?.hangUpForCredits()
            } catch {
                // Cancelled: the credential was renewed, or the call ended another way.
                return
            }
        }
    }

    /// Somebody may have topped the account up since.
    private func askForCreditsAgain() {
        if let gemini { Task { await gemini.rotateCredential() } }
        if let openAi = client as? OpenAiLiveClient { Task { await openAi.renew() } }
    }

    func cancelCreditEnding() {
        creditEnding?.cancel()
        creditEnding = nil
    }

    func hangUpForCredits() {
        endedForCredits = true
        onSessionEnded?(.refused("The call ended because the credits ran out.",
                                 code: VoiceRefusalCode.creditsEnded))
    }

    private func playCreditBeeps() {
        do {
            let player = try AVAudioPlayer(data: VoiceCreditEnding.beeps())
            creditBeeps = player
            player.play()
        } catch {
            VoiceLog.failure("credit warning tone could not play")
        }
    }

    private static func sleep(until deadline: Date) async throws {
        try await Task.sleep(nanoseconds: UInt64(max(0, deadline.timeIntervalSinceNow) * 1_000_000_000))
    }
}

/// Why a call stopped, as a code the app turns into the person's language.
enum VoiceRefusalCode {
    static let creditsEnded = "VOICE_CREDITS_ENDED"
    static let microphoneDenied = "MICROPHONE_DENIED"
    static let usageUnreadable = "VOICE_USAGE_UNREADABLE"
    static let usageNotSaved = "VOICE_USAGE_NOT_SAVED"
    static let deviceCannotCall = "VOICE_DEVICE_CANNOT_CALL"
    static let callInProgress = "VOICE_CALL_IN_PROGRESS"

    static func of(_ error: Error) -> String? {
        if case .http(_, let code, _)? = error as? NessieVoiceApiError { return code }
        return (error as? VoiceCallError)?.refusal
    }
}
