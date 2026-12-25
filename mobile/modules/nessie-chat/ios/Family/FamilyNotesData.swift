import Foundation

/// The two shelves: the documents of the family's own project, and the person's own documents.
enum FamilyNotesShelf: String, CaseIterable, Identifiable {
  case family, mine
  var id: String { rawValue }
  var other: FamilyNotesShelf { self == .family ? .mine : .family }
  func word(_ key: String) -> String { familyHouseText("notes.shelf." + rawValue + "." + key) }
}

struct FamilyNotesSpaces: Equatable {
  /// Nil when the family has no chat, and so no project, yet.
  let family: String?
  let mine: String

  func space(_ shelf: FamilyNotesShelf) -> String? { shelf == .family ? family : mine }

  func shelf(of spaceID: String) -> FamilyNotesShelf? {
    spaceID == family ? .family : spaceID == mine ? .mine : nil
  }

  static func load(_ api: ChatAPI) async throws -> FamilyNotesSpaces {
    var family: String?
    if let project = try await FamilyHousehold.projectID(api) {
      let path = "/api/v1/knowledge/projects/" + ClientsLink.segment(project) + "/documents"
      family = try await api.get(path, "POST", [:]).id
    }
    let mine = try await api.get("/api/v1/knowledge/my-docs", "POST", [:])["spaceId"].text
    guard !mine.isEmpty else { throw ChatFailure(message: familyHouseText("notes.error")) }
    return FamilyNotesSpaces(family: family, mine: mine)
  }
}

enum FamilyNotes {
  /// The longest line a note's card shows; the page's `summary` holds the same line.
  private static let lineLength = 140

  static func path(_ spaceID: String) -> String {
    "/api/v1/knowledge/spaces/" + ClientsLink.segment(spaceID) + "/page-summaries"
  }

  /// A shelf shows live documents only, newest change first (`shelfNotes`).
  static func list(_ rows: ChatValue) -> [DocsPage] {
    rows.items.compactMap { DocsPage($0) }
      .filter { $0.kind == "document" && $0.status != "archived" && $0.value["deletedAt"].text.isEmpty }
      .sorted { $0.updatedAt == $1.updatedAt ? $0.id < $1.id : $0.updatedAt > $1.updatedAt }
  }

  /// Every word typed appears in the title or the line, in any order and any case.
  static func matches(_ note: DocsPage, _ query: String) -> Bool {
    let text = (note.title + " " + note.summary).lowercased(with: chatLocale())
    return query.lowercased(with: chatLocale()).split(whereSeparator: \.isWhitespace)
      .allSatisfy { text.contains($0) }
  }

  /// The time today, the day this week, the date before that.
  static func changed(_ note: DocsPage, now: Date = Date()) -> String {
    guard let when = chatDate(note.updatedAt) else { return "" }
    let today = Calendar.current.startOfDay(for: now)
    let style = Date.FormatStyle(locale: chatLocale())
    if when >= today {
      return familyHouseText("notes.changed.today", ["time": when.formatted(style.hour().minute())])
    }
    if when >= today.addingTimeInterval(-6 * 86_400) {
      return familyHouseText("notes.changed.day", ["day": when.formatted(style.weekday(.wide))])
    }
    let date = when.formatted(style.day().month(.abbreviated).year())
    return familyHouseText("notes.changed.date", ["date": date])
  }

  /// The first line of a note's text, without its markup (`noteLine`). Empty for a note with no text.
  static func line(_ html: String) -> String {
    let broken = html.replacingOccurrences(
      of: #"</(p|h[1-6]|li|blockquote|pre|tr|div)>|<br\s*/?>"#, with: "\n",
      options: [.regularExpression, .caseInsensitive])
    let bare = broken.replacingOccurrences(of: "<[^>]*>", with: "", options: .regularExpression)
    for raw in bare.split(separator: "\n") {
      let line = decoded(String(raw)).split(whereSeparator: \.isWhitespace).joined(separator: " ")
      guard !line.isEmpty else { continue }
      guard line.count > lineLength else { return line }
      return String(line.prefix(lineLength - 1)).trimmingCharacters(in: .whitespaces) + "…"
    }
    return ""
  }

  /// The entities the document writer produces. `&amp;` goes last, so it is never decoded twice.
  private static func decoded(_ text: String) -> String {
    [("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&apos;", "'"), ("&#39;", "'"), ("&nbsp;", " "),
      ("&amp;", "&")]
      .reduce(text) { $0.replacingOccurrences(of: $1.0, with: $1.1) }
  }
}
