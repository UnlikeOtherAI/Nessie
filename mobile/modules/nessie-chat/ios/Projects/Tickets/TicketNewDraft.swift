import Foundation
import OSLog

/// A new ticket's words and choices, kept on this device until it is made. The web keeps its draft, so
/// closing or swiping the sheet away loses nothing.
struct TicketNewDraft: Codable, Equatable {
  var title = ""
  var purpose = ""
  var detail = ""
  var points = ""
  /// `TicketStore.draft` as JSON: the choices made so far.
  var choices = Data()

  var isEmpty: Bool {
    [title, purpose, detail, points].allSatisfy { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  }

  var choiceValue: ChatValue? { try? JSONDecoder().decode(ChatValue.self, from: choices) }

  static func encoded(_ value: ChatValue) -> Data {
    guard JSONSerialization.isValidJSONObject(value.devJSON) else { return Data() }
    return (try? JSONSerialization.data(withJSONObject: value.devJSON, options: [.sortedKeys])) ?? Data()
  }
}

/// One draft per destination, on the person's own shelf, under their server, organisation and team.
struct TicketDraftFile {
  private static let log = Logger(subsystem: "com.unlikeotherai.nessie", category: "projects")
  private let url: URL
  private let user: String

  /// `destination` names the board or epic the ticket is for; "global" for New ticket, as on the web.
  init(api: ChatAPI, destination: String) {
    let scope = api.drafts.scope
    let place = [scope.endpoint.absoluteString, scope.organization, scope.team, destination].joined(separator: "|")
    user = scope.user
    url = PersonStore.item(PersonStore.digest(place) + ".json", on: .tickets, user: scope.user)
  }

  func read() -> TicketNewDraft? {
    guard let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder().decode(TicketNewDraft.self, from: data)
  }

  /// Keeps the draft as it stands. An empty one, or one holding a credential, leaves no file.
  func write(_ draft: TicketNewDraft) {
    let words = [draft.title, draft.purpose, draft.detail].joined(separator: "\n")
    guard !draft.isEmpty, ChatSecretScan.detect(words).isEmpty else { return clear() }
    do {
      try PersonStore.open(url.deletingLastPathComponent(), user: user)
      try JSONEncoder().encode(draft).write(to: url, options: [.atomic, .completeFileProtection])
    } catch {
      Self.log.notice("A ticket draft was not kept: \(error.localizedDescription, privacy: .public)")
    }
  }

  func clear() {
    guard FileManager.default.fileExists(atPath: url.path) else { return }
    do {
      try FileManager.default.removeItem(at: url)
    } catch {
      Self.log.notice("A ticket draft was not removed: \(error.localizedDescription, privacy: .public)")
    }
  }
}
