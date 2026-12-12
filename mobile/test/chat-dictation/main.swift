import Foundation

func L(_ value: String) -> String { value }

final class ChatAPI: @unchecked Sendable {
  func get(_ path: String, _ method: String = "GET", _ body: [String: String]? = nil) async throws -> ChatValue {
    precondition(path == "/api/v1/messaging/voice/capability")
    return .object(["available": .flag(true)])
  }
}

@main @MainActor enum DictationChecks {
  static func main() async { await ChatDictation.verifyRecordings() }
}

// The simulator harness compiles this extension in the recorder's file so the app keeps its recording state private.
extension ChatDictation {
  static func verifyRecordings() async {
    let dictation = ChatDictation(api: ChatAPI())
    guard case .route(.team) = await dictation.choose() else { fatalError("Legacy bridge routing changed") }
    ChatDictationBridge.connect(true)
    reply(with: "{\"phase\":\"ready\",\"enabled\":true}")
    guard case .route(.device) = await dictation.choose() else { fatalError("Lost local choice") }
    reply(with: "{\"phase\":\"ready\",\"enabled\":false}")
    guard case .route(.team) = await dictation.choose() else { fatalError("Lost team choice") }
    for response in ["{\"error\":\"failed\"}", "{\"phase\":\"ready\"}", "{}", "invalid JSON"] {
      reply(with: response)
      guard case .fail = await dictation.choose() else { fatalError("Bad status allowed recording") }
    }
    ChatDictationBridge.send = { _ in }
    guard case .fail = await dictation.choose() else { fatalError("Timeout allowed recording") }
    ChatDictationBridge.connect(false)
    guard case .fail = await dictation.choose() else { fatalError("Disconnected listener allowed recording") }
    for fails in [false, true] { await staleCompletion(fails: fails) }
    print("Passed saved choice, failed status, timeout, disconnect and late success/error checks")
  }

  private static func reply(with json: String) {
    ChatDictationBridge.send = { request in
      ChatDictationBridge.reply(request["id"] as! String, json)
    }
  }

  private static func staleCompletion(fails: Bool) async {
    let dictation = ChatDictation(api: ChatAPI())
    var transcripts: [String] = []
    dictation.onTranscript = { transcripts.append($0) }
    var first: CheckedContinuation<String, Error>?
    let old = Task<String, Error> {
      try await withCheckedThrowingContinuation { first = $0 }
    }
    dictation.jobs = [old]
    dictation.totalSamples = 1
    dictation.state = .recording
    let oldFinish = Task { await dictation.finishTeam() }
    while dictation.state != .transcribing || first == nil { await Task.yield() }
    dictation.cancel()
    precondition(old.isCancelled)

    let (newStream, newest) = AsyncStream<String>.makeStream()
    dictation.jobs = [Task {
      for await value in newStream { return value }
      return ""
    }]
    dictation.totalSamples = 1
    dictation.state = .recording
    let newFinish = Task { await dictation.finishTeam() }
    while dictation.state != .transcribing { await Task.yield() }
    if fails { first!.resume(throwing: URLError(.cancelled)) } else { first!.resume(returning: "old") }
    await oldFinish.value
    precondition(dictation.state == .transcribing && transcripts.isEmpty && dictation.error == nil)
    newest.yield("new")
    newest.finish()
    await newFinish.value
    precondition(dictation.state == .idle && transcripts == ["new"] && dictation.error == nil)
  }
}
