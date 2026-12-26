import Foundation

/// A batch job's form (`useTaskSetForm`): what its fields hold, and the job they describe as the API takes it.
struct AutoBatchDraft: Equatable {
  static let formats = ["csv", "tsv", "xlsx", "sqlite", "json", "jsonl"]
  static let empty = ChatValue.object(["provider": .string(""), "model": .string("")])
  static let numbers = ["headerRow", "firstRow", "lastRow"]

  var name = ""
  var objective = ""
  var instructions = ""
  var processor = AutoBatchDraft.empty
  var source = ChatValue.null
  var output = ChatValue.object(["kind": .string("journal")])
  var receiver = ChatValue.null
  var parallel = 1
  var attempts = 3
  var search = "none"
  /// "field = column", a line each.
  var sourceFields = ""
  var resultColumns = ""

  /// A new job, with the file Documents sent it when it did.
  init(query: [String: String] = [:]) {
    guard let page = query["sourcePageId"], let version = query["sourceVersionId"] else { return }
    source = Self.source(page: page, version: version, format: Self.format("source." + (query["format"] ?? "csv")))
  }

  init(_ set: ChatValue) {
    name = set["name"].text
    objective = set["objective"].text
    instructions = set["instructions"].text
    processor = set["processor"]
    source = set["source"]
    output = set["output"]
    receiver = set["receiver"]
    parallel = max(1, set["maxParallelRequests"].count)
    attempts = max(1, set["maxAttempts"].count)
    search = set["search"].text.isEmpty ? "none" : set["search"].text
    sourceFields = Self.lines(source["selection"]["fields"])
    resultColumns = kind == "spreadsheet" ? Self.lines(output["fields"]) : ""
  }

  var kind: String { output["kind"].text }

  /// The conversations a receiver agent can be handed a job in: ones its owner is a
  /// member of and the agent is in. The server accepts no other.
  static func receiverChannels(_ channels: [ChatValue], agent: ChatValue?) -> [ChatValue] {
    let bound = Set((agent?["channelIds"].items ?? []).map(\.text))
    return channels.filter { $0["viewerIsMember"].yes && bound.contains($0.id) }
  }

  static func format(_ filename: String) -> String {
    let ending = filename.split(separator: ".").last.map { $0.lowercased() } ?? ""
    return formats.contains(ending) ? ending : "csv"
  }

  /// The version of a file a job reads. Nil for a page that has none.
  static func source(from page: ChatValue) -> ChatValue? {
    let version = page["latestVersion"].id
    guard !version.isEmpty else { return nil }
    let format = page["kind"].text == "spreadsheet" ? "xlsx" : Self.format(page["title"].text)
    return source(page: page.id, version: version, format: format)
  }

  private static func source(page: String, version: String, format: String) -> ChatValue {
    .object([
      "kind": .string("document"), "pageId": .string(page), "versionId": .string(version),
      "format": .string(format), "selection": .object([:])
    ])
  }

  private static func lines(_ fields: ChatValue) -> String {
    Auto.fields(fields).sorted { $0.key < $1.key }
      .map { $0.key + " = " + ($0.value.text.isEmpty ? String($0.value.count) : $0.value.text) }
      .joined(separator: "\n")
  }

  /// "name = source", a line each. A line without "=" names both.
  private static func pairs(_ text: String) -> [(String, String)] {
    text.split(separator: "\n").compactMap { line in
      let trimmed = line.trimmingCharacters(in: .whitespaces)
      guard !trimmed.isEmpty else { return nil }
      guard let split = trimmed.firstIndex(of: "=") else { return (trimmed, trimmed) }
      return (
        trimmed[..<split].trimmingCharacters(in: .whitespaces),
        trimmed[trimmed.index(after: split)...].trimmingCharacters(in: .whitespaces)
      )
    }
  }

  func selection(_ key: String) -> String {
    let value = source["selection"][key]
    return Auto.number(value).map { String(Int($0)) } ?? value.text
  }

  mutating func select(_ key: String, _ text: String) {
    var value: ChatValue? = text.isEmpty ? nil : .string(text)
    if Self.numbers.contains(key), let number = Int(text) { value = .number(Double(number)) }
    source = Auto.setting(source, "selection", Auto.setting(source["selection"], key, value))
  }

  mutating func receive(_ key: String, _ value: String) {
    receiver = Auto.setting(receiver, key, .string(value))
  }

  /// The job these fields describe.
  var input: ChatValue {
    var source = source
    if source != .null {
      var fields: [String: ChatValue] = [:]
      for (field, column) in Self.pairs(sourceFields) {
        let digits = !column.isEmpty && column.allSatisfy { ("0"..."9").contains($0) }
        if digits, let number = Int(column) {
          fields[field] = .number(Double(number))
        } else {
          fields[field] = .string(column)
        }
      }
      source = Auto.setting(source, "selection", Auto.setting(
        source["selection"], "fields", fields.isEmpty ? nil : .object(fields)))
    }
    var output = output
    if kind == "spreadsheet" {
      var fields: [String: ChatValue] = [:]
      for (column, field) in Self.pairs(resultColumns) { fields[column] = .string(field) }
      output = Auto.setting(output, "fields", .object(fields))
    }
    return .object([
      "name": .string(name.trimmingCharacters(in: .whitespacesAndNewlines)),
      "objective": .string(objective.trimmingCharacters(in: .whitespacesAndNewlines)),
      "instructions": .string(instructions), "processor": processor, "source": source, "output": output,
      "receiver": receiver, "maxParallelRequests": .number(Double(parallel)),
      "maxAttempts": .number(Double(attempts)), "search": .string(search)
    ])
  }

  /// The fields that do not hold yet, as `TaskSetCreateSchema` reads them.
  var invalid: Set<String> {
    var fields = Set<String>()
    let blank = { (text: String) in text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    if blank(name) || name.count > 200 { fields.insert("name") }
    if blank(objective) { fields.insert("objective") }
    if processor["provider"].text.isEmpty || processor["model"].text.isEmpty { fields.insert("processor") }
    let input = input
    if source != .null {
      let selection = input["source"]["selection"]
      let rows = Self.numbers.contains { key in
        selection[key] != .null && (Auto.number(selection[key]) ?? 0) < 1
      }
      let columns = Auto.fields(selection["fields"]).contains { name, value in
        name.isEmpty || value == .string("") || value == .number(0)
      }
      if rows || columns { fields.insert("source") }
    }
    if kind != "journal", output["spaceId"].text.isEmpty { fields.insert("output") }
    if kind == "spreadsheet", Auto.fields(input["output"]["fields"]).values.contains(.string("")) {
      fields.insert("output")
    }
    if receiver != .null, receiver["agentId"].text.isEmpty || receiver["channelId"].text.isEmpty
      || blank(receiver["instructions"].text) {
      fields.insert("receiver")
    }
    return fields
  }
}
