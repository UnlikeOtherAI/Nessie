import Foundation

/// What a board card says beyond the ticket's name (web `KanbanCard`): the start of its description, its
/// labels and the fields its project shows on cards, and what hangs on it.
enum TicketCardFacts {
  /// `CARD_FIELD_CHIP_LIMIT`: labels and field values share one cap.
  private static let chipLimit = 3
  private static let excerptLength = 180

  /// The description read as words: images drop out, links keep their text, the markers go.
  static func excerpt(_ task: ChatValue) -> String {
    let purpose = task["title"].text.isEmpty ? "" : plain(task["purpose"].text)
    let text = purpose.isEmpty ? plain(task["detail"].text) : purpose
    guard text.count > excerptLength else { return text }
    return String(text.prefix(excerptLength)).trimmingCharacters(in: .whitespaces) + "..."
  }

  private static func plain(_ markdown: String) -> String {
    let steps: [(String, String)] = [
      ("!\\[[^\\]]*\\]\\([^)]*\\)", " "), ("\\[([^\\]]*)\\]\\([^)]*\\)", "$1"),
      ("(?m)^\\s{0,3}(?:#{1,6}\\s+|>\\s?|[-*+]\\s+|\\d+[.)]\\s+)", ""), ("(?m)^\\s*(?:```|~~~).*$", ""),
      ("(\\*\\*|__|\\*|_|`)(?=\\S)([^\\n]*?\\S)\\1", "$2"), ("\\s+", " ")
    ]
    return steps.reduce(markdown) { text, step in
      text.replacingOccurrences(of: step.0, with: step.1, options: .regularExpression)
    }
    .trimmingCharacters(in: .whitespacesAndNewlines)
  }

  /// Labels first, then the values of the fields marked for cards; what does not fit is one "+N".
  static func chips(_ task: ChatValue, fields: [ChatValue], people: [ChatValue]) -> String {
    let shown = fields.filter { $0["showOnCard"].yes }
      .sorted { (ticketsNumber($0["position"]) ?? 0) < (ticketsNumber($1["position"]) ?? 0) }
    let all = task["labels"].items.map { $0["name"].text }
      + shown.flatMap { values($0, task["fieldValues"][$0.id], people: people) }
    let line = all.prefix(chipLimit).joined(separator: ", ")
    return all.count > chipLimit ? line + " +" + String(all.count - chipLimit) : line
  }

  private static func values(_ field: ChatValue, _ value: ChatValue, people: [ChatValue]) -> [String] {
    if value == .null || value == .string("") { return [] }
    let option = { (id: String) in field["options"].items.first { $0.id == id }?["label"].text }
    switch field["type"].text {
    case "select": return option(value.text).map { [$0] } ?? []
    case "multi_select": return value.items.compactMap { option($0.text) }
    case "user":
      let name = people.first { $0.id == value.text }?["displayName"].text ?? ""
      return name.isEmpty ? [] : [name]
    case "number":
      guard let number = ticketsNumber(value) else { return [] }
      let text = number == number.rounded() ? String(format: "%.0f", number) : String(number)
      return [field["name"].text + " " + text]
    default: return value.text.isEmpty ? [] : [String(value.text.prefix(40))]
    }
  }

  static func evals(_ task: ChatValue) -> String {
    let progress = task["evalProgress"]
    guard progress != .null else { return "" }
    return projectsText(
      "evals.progressNamed",
      ["checked": String(progress["checked"].count), "total": String(progress["total"].count)])
  }

  /// Comments and files, each only when there is one.
  static func counts(_ task: ChatValue) -> [String] {
    ["comments": task["commentCount"].count, "files": task["attachmentCount"].count]
      .sorted { $0.key < $1.key }
      .map { $0.value > 0 ? counted("board." + $0.key, $0.value) : "" }
  }

  private static func counted(_ key: String, _ count: Int) -> String {
    let czech = chatLocale().language.languageCode?.identifier == "cs"
    let form = count == 1 ? "one" : (czech && (2...4).contains(count) ? "few" : "other")
    return projectsText(key + "_" + form, ["count": String(count)])
  }
}
