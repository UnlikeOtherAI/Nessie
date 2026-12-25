import Foundation

func event(_ json: String) -> OpenAiLiveEvent? { OpenAiLiveEvent.parse(Data(json.utf8)) }

precondition(event("{\"type\":\"session.started\",\"session\":{\"id\":\"s\"}}") == .started)
precondition(event("{\"type\":\"session.input_transcript.delta\",\"delta\":\"Ahoj\"}")
  == .heard(text: "Ahoj", isFinal: false))
precondition(event("{\"type\":\"session.input_transcript.delta\",\"text\":\"Ahoj\",\"final\":true}")
  == .heard(text: "Ahoj", isFinal: true))
precondition(event("{\"type\":\"session.input_transcript.completed\",\"transcript\":\"Ahoj světe\"}")
  == .heard(text: "Ahoj světe", isFinal: true))
precondition(event("{\"type\":\"session.input_transcript.delta\",\"delta\":\"\"}") == nil)
precondition(event("{\"type\":\"session.output_transcript.delta\",\"delta\":\"Hi\"}")
  == .said(text: "Hi", isFinal: false))
precondition(event("{\"type\":\"session.output_transcript.done\"}") == .said(text: "", isFinal: true))

// The id is looked for in three places, and a request without one cannot be answered.
precondition(event("{\"type\":\"session.delegation.created\",\"delegation\":{\"id\":\"a\"},\"id\":\"c\"}")
  == .delegation(id: "a"))
precondition(event("{\"type\":\"session.delegation.created\",\"delegation_id\":\"b\",\"id\":\"c\"}")
  == .delegation(id: "b"))
precondition(event("{\"type\":\"session.delegation.created\",\"id\":\"c\"}") == .delegation(id: "c"))
precondition(event("{\"type\":\"session.delegation.created\"}") == nil)

precondition(event("{\"type\":\"session.usage.updated\",\"usage\":{\"active_seconds\":12.5,\"standby_seconds\":3}}")
  == .usage(seconds: 12.5, standbySeconds: 3))
precondition(event("{\"type\":\"session.usage.updated\",\"seconds\":0}") == .usage(seconds: 0, standbySeconds: nil))
precondition(event("{\"type\":\"session.usage.updated\",\"active_seconds\":-1,\"seconds\":true,\"total_seconds\":7}")
  == .usage(seconds: 7, standbySeconds: nil))
precondition(event("{\"type\":\"session.input_audio.muted\"}") == .inputMuted(true))
precondition(event("{\"type\":\"session.closed\",\"reason\":\"x\"}") == .closed)
precondition(event("{\"type\":\"error\",\"error\":{\"message\":\"v=0 secret\"}}") == .failed)
precondition(event("{\"type\":\"something.new\"}") == nil && event("[]") == nil && event("not json") == nil)

func sent(_ frame: Data?) -> NSDictionary? {
  frame.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? NSDictionary
}
precondition(sent(OpenAiLiveFrame.commentary(" Done. ", delegation: "d")) == [
  "type": "session.commentary.append", "item": ["content": "Done.", "delegation_id": "d"]
])
precondition(sent(OpenAiLiveFrame.commentary("Bye")) == [
  "type": "session.commentary.append", "item": ["content": "Bye"]
])
precondition(OpenAiLiveFrame.commentary("  ") == nil)
precondition(sent(OpenAiLiveFrame.mute(true)) == ["type": "session.input_audio.mute"])
precondition(sent(OpenAiLiveFrame.mute(false)) == ["type": "session.input_audio.unmute"])
precondition(sent(OpenAiLiveFrame.close) == ["type": "session.close"])

func lines(_ collector: VoiceTranscriptCollector) -> [String] {
  collector.lines.map { "\($0.speaker)@\($0.atMs): \($0.text)" }
}

// A turn each way: the words so far show at once, the whole text replaces them, and a line is sent.
let call = VoiceTranscriptCollector()
precondition(call.apply(.heard(text: "What is", isFinal: false), atMs: 10)
  == OpenAiLiveTurn(finishedLine: false, assistantSpeaking: false))
precondition(call.liveUserText == "What is" && call.lines.isEmpty)
precondition(call.apply(.heard(text: "What is new?", isFinal: true), atMs: 20).finishedLine)
precondition(call.apply(.said(text: "Two", isFinal: false), atMs: 30)
  == OpenAiLiveTurn(finishedLine: false, assistantSpeaking: true))
precondition(call.apply(.said(text: "", isFinal: true), atMs: 40)
  == OpenAiLiveTurn(finishedLine: true, assistantSpeaking: false))
precondition(lines(call) == ["user@20: What is new?", "assistant@40: Two"])

// Talking over an answer keeps what was said of it, and closes it before the new words.
let interrupted = VoiceTranscriptCollector()
_ = interrupted.apply(.said(text: "The first", isFinal: false), atMs: 5)
precondition(interrupted.apply(.heard(text: "Stop", isFinal: false), atMs: 6)
  == OpenAiLiveTurn(finishedLine: true, assistantSpeaking: false))
precondition(lines(interrupted) == ["assistant@6: The first"] && interrupted.liveUserText == "Stop")
// An answer that starts before the person's words are final closes them.
precondition(interrupted.apply(.said(text: "Right", isFinal: false), atMs: 7).finishedLine)
precondition(lines(interrupted) == ["assistant@6: The first", "user@7: Stop"])

// A hand-over closes both sides first, because Nessie reads the request from the record.
let handed = VoiceTranscriptCollector()
_ = handed.apply(.heard(text: "Book it", isFinal: false), atMs: 1)
precondition(handed.apply(.delegation(id: "d"), atMs: 2).finishedLine && lines(handed) == ["user@2: Book it"])
precondition(handed.apply(.usage(seconds: 1, standbySeconds: nil), atMs: 3) == OpenAiLiveTurn())
print("OpenAI call events pass")
