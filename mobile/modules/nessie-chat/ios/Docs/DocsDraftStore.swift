import Foundation

/// The parts of a document a person changed that the server has not confirmed.
struct DocsDraft: Codable, Equatable {
  /// The revision the words were written over.
  var revision: Int
  var writtenAt: Date
  var title: String?
  var labels: String?
  var summary: String?
  var body: String?

  /// Whether the server already holds every word of this draft.
  func isStored(in page: DocsPage, content: DocsContent) -> Bool {
    let blocks = content.blocks.isEmpty ? [.paragraph([])] : content.blocks
    return (title ?? page.title) == page.title
      && (labels.map(DocsDraft.names) ?? page.labels) == page.labels
      && (summary ?? page.summary) == page.summary
      && (body == nil || body == DocsContent.stored(content.markdown, blocks))
  }

  static func names(_ labels: String) -> [String] {
    labels.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
  }
}

/// Unsaved words on the device, one file per server, team and document. They outlast the editor, the app and a
/// change of team, and go when that person signs out (`PersonStore`).
struct DocsDraftStore {
  private let file: URL
  private let user: String

  init(api: ChatAPI, pageID: String) {
    let place = [api.endpoint.absoluteString, api.organizationID, api.teamID, pageID].joined(separator: "|")
    user = api.userID
    file = PersonStore.item(PersonStore.digest(place) + ".json", on: .documents, user: user)
  }

  func read() throws -> DocsDraft? {
    guard FileManager.default.fileExists(atPath: file.path) else { return nil }
    return try JSONDecoder().decode(DocsDraft.self, from: Data(contentsOf: file))
  }

  func write(_ draft: DocsDraft) throws {
    try PersonStore.open(file.deletingLastPathComponent(), user: user)
    try JSONEncoder().encode(draft).write(to: file, options: [.atomic, .completeFileProtection])
  }

  func clear() throws {
    guard FileManager.default.fileExists(atPath: file.path) else { return }
    try FileManager.default.removeItem(at: file)
  }
}
