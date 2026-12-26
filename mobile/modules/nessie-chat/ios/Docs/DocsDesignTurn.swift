import Foundation

/// What this person last asked the designer for on a page, and what came back. The answer is read from their
/// conversation while the page is open, so they can stay and watch the page change. The same rules live in
/// docs/DocsDesignTurn.kt.
@MainActor final class DocsDesignTurn: ObservableObject {
  struct Question: Equatable {
    let thread: String
    /// The server's time of the message: only what was said after it can answer it.
    let sentAt: String
    let asked: Date
  }

  /// Nil while the designer owes no answer.
  @Published private(set) var question: Question?
  /// The designer's last words, without their formatting.
  @Published private(set) var answer: String?
  /// What was typed for the designer and has not been sent.
  @Published var words = ""
  /// The person went to the conversation, where the answer is: it is not said again over the page.
  var isReadInChat = false

  private static let rest = Duration.seconds(2)
  /// After this long the page stops saying that the designer is working. The conversation knows what became of it.
  private static let patience: TimeInterval = 900
  private static let longest = 220

  func began(thread: String, sentAt: String) {
    guard !sentAt.isEmpty else { return }
    answer = nil
    isReadInChat = false
    question = Question(thread: thread, sentAt: sentAt, asked: Date())
  }

  /// Waits for the answer to the question that is open now. Nil when there is nothing to say about it.
  func follow(_ api: ChatAPI) async -> String? {
    guard let open = question else { return nil }
    while api.isActive, Date().timeIntervalSince(open.asked) < Self.patience {
      do { try await Task.sleep(for: Self.rest) } catch { return nil }
      // One read that failed is followed by the next.
      guard let said = try? await answered(open, api) else { continue }
      if said.isWhole, !isReadInChat, !Task.isCancelled { await read(open, api) }
      guard !Task.isCancelled, question == open else { return nil }
      answer = said.line
      // Whoever waits here is let go with the question.
      question = nil
      return isReadInChat ? nil : said.line
    }
    if !Task.isCancelled, question == open { question = nil }
    return nil
  }

  /// `isWhole` when these are all the words the designer said, so there is nothing left to read in the conversation.
  private struct Said {
    let line: String
    let isWhole: Bool
  }

  private func thread(_ question: Question) -> String {
    "/api/v1/messaging/threads/" + ClientsLink.segment(question.thread)
  }

  /// Said in full over the page, the answer does not wait as unread in Channels. A mark that failed stays unread.
  private func read(_ question: Question, _ api: ChatAPI) async {
    _ = try? await api.get(thread(question) + "/read", "POST")
  }

  /// The designer can say something on the way: its last words are the answer once it has stopped working.
  private func answered(_ question: Question, _ api: ChatAPI) async throws -> Said? {
    let base = thread(question)
    let since = question.sentAt.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
    let found = try await api.get(base + "/messages?fromCreatedAt=" + since, forceNetwork: true)
    let said = found.items.filter { $0["role"].text == "assistant" }.map(chatMessageText).filter { !$0.isEmpty }
    guard let last = said.last, try await api.get(base + "/thinking", forceNetwork: true)["runs"].items.isEmpty else {
      return nil
    }
    let content = DocsContent.read(last)
    let line = content.line(atMost: Self.longest)
    return Said(line: line, isWhole: said.count == 1 && line == content.line(atMost: .max))
  }
}
