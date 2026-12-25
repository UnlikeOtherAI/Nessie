import Foundation

/// What OpenAI says on a call's data channel, and what the app says back
/// (`admin/src/facades/voice/openai-realtime-protocol.ts`). The app holds no OpenAI credential: Nessie sets the
/// session up and only hands back the answer to the app's offer.
enum OpenAiLiveEvent: Equatable {
    case started
    case heard(text: String, isFinal: Bool)
    case said(text: String, isFinal: Bool)
    /// OpenAI wants the agent's own run to answer.
    case delegation(id: String)
    case inputMuted(Bool)
    case usage(seconds: Double?, standbySeconds: Double?)
    case closed
    case failed

    /// `nil` for anything this app does not read. OpenAI's own error words stay out of it, so out of every log.
    static func parse(_ data: Data) -> OpenAiLiveEvent? {
        guard let event = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let type = event["type"] as? String else { return nil }
        switch type {
        case "session.started":
            return .started
        case "session.input_transcript.delta", "session.input_transcript.completed":
            return words(event, whole: type.hasSuffix("completed")).map { .heard(text: $0.text, isFinal: $0.isFinal) }
        case "session.output_transcript.delta", "session.output_transcript.completed",
             "session.output_transcript.done":
            return words(event, whole: !type.hasSuffix("delta")).map { .said(text: $0.text, isFinal: $0.isFinal) }
        case "session.delegation.created":
            let nested = (event["delegation"] as? [String: Any])?["id"] as? String
            guard let id = nested ?? event["delegation_id"] as? String ?? event["id"] as? String,
                  !id.isEmpty else { return nil }
            return .delegation(id: id)
        case "session.input_audio.muted":
            return .inputMuted(true)
        case "session.input_audio.unmuted":
            return .inputMuted(false)
        case "session.usage.updated":
            let usage = event["usage"] as? [String: Any] ?? event
            return .usage(
                seconds: count(usage, ["active_seconds", "activeSeconds", "seconds", "total_seconds"]),
                standbySeconds: count(usage, ["standby_seconds", "standbySeconds"]))
        case "session.closed":
            return .closed
        case "error":
            return .failed
        default:
            return nil
        }
    }

    private static func words(_ event: [String: Any], whole: Bool) -> (text: String, isFinal: Bool)? {
        let text = event["delta"] as? String ?? event["transcript"] as? String ?? event["text"] as? String ?? ""
        let isFinal = whole || event["final"] as? Bool == true
        return text.isEmpty && !isFinal ? nil : (text, isFinal)
    }

    private static func count(_ usage: [String: Any], _ keys: [String]) -> Double? {
        for key in keys {
            guard let number = usage[key] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { continue }
            if number.doubleValue.isFinite, number.doubleValue >= 0 { return number.doubleValue }
        }
        return nil
    }
}

enum OpenAiLiveFrame {
    /// Has the model say something in its own voice; `delegation` names the request it answers.
    static func commentary(_ text: String, delegation: String? = nil) -> Data? {
        let content = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !content.isEmpty else { return nil }
        var item: [String: Any] = ["content": content]
        if let delegation { item["delegation_id"] = delegation }
        return encode(["type": "session.commentary.append", "item": item])
    }

    static func mute(_ muted: Bool) -> Data? {
        encode(["type": muted ? "session.input_audio.mute" : "session.input_audio.unmute"])
    }

    static var close: Data? { encode(["type": "session.close"]) }

    private static func encode(_ frame: [String: Any]) -> Data? {
        try? JSONSerialization.data(withJSONObject: frame)
    }
}

/// What a spoken event did to the call's record.
struct OpenAiLiveTurn: Equatable {
    /// A line was finished, so the record can be sent.
    var finishedLine = false
    /// `nil` leaves it as it was.
    var assistantSpeaking: Bool?
}

extension VoiceTranscriptCollector {
    /// Either side speaking closes what the other was saying (`openai-webrtc-transport.ts`), so a person who
    /// talks over an answer keeps the part of it that was said.
    func apply(_ event: OpenAiLiveEvent, atMs: Int) -> OpenAiLiveTurn {
        var turn = OpenAiLiveTurn()
        switch event {
        case .heard(let text, let isFinal):
            if !liveAssistantText.isEmpty {
                finalise(atMs: atMs)
                turn.finishedLine = true
            }
            turn.assistantSpeaking = false
            guard isFinal else {
                appendUser(text)
                break
            }
            if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { replaceUser(text) }
            finaliseUser(atMs: atMs)
            turn.finishedLine = true
        case .said(let text, let isFinal):
            if !liveUserText.isEmpty {
                finaliseUser(atMs: atMs)
                turn.finishedLine = true
            }
            guard isFinal else {
                appendAssistant(text)
                turn.assistantSpeaking = true
                break
            }
            if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { replaceAssistant(text) }
            finalise(atMs: atMs)
            turn.finishedLine = true
            turn.assistantSpeaking = false
        case .delegation, .closed:
            finalise(atMs: atMs)
            turn.finishedLine = true
            turn.assistantSpeaking = false
        case .started, .inputMuted, .usage, .failed:
            break
        }
        return turn
    }
}
