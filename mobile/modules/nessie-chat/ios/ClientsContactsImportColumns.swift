import SwiftUI

private let importNewDetail = "+new"

/// What each column holds, with a value from it; Save waits until the columns can be read.
struct ContactsImportColumns: View {
  let batch: ChatValue
  let busy: Bool
  let preview: (String, Int) -> Void
  let suggest: () -> Void
  let back: (() -> Void)?
  let save: ([[String: Any]]) -> Void
  @State private var chosen: [Int: String]
  @State private var labels: [Int: String]
  @State private var worksheet: String
  @State private var headerRow: Int

  init(
    batch: ChatValue, busy: Bool, preview: @escaping (String, Int) -> Void, suggest: @escaping () -> Void,
    back: (() -> Void)?, save: @escaping ([[String: Any]]) -> Void
  ) {
    self.batch = batch; self.busy = busy; self.preview = preview; self.suggest = suggest
    self.back = back; self.save = save
    var chosen: [Int: String] = [:], labels: [Int: String] = [:]
    for entry in batch["mappings"].items {
      let index = entry["column"].count, destination = entry["destination"]
      chosen[index] = destination["kind"].text == "new" ? importNewDetail : destination["key"].text
      if destination["kind"].text == "new" { labels[index] = destination["label"].text }
    }
    _chosen = State(initialValue: chosen)
    _labels = State(initialValue: labels)
    let selected = batch["selection"]["sheet"].text
    _worksheet = State(initialValue: selected.isEmpty ? batch["sheets"].items.first?["name"].text ?? "" : selected)
    _headerRow = State(initialValue: max(1, batch["selection"]["headerRow"].count))
  }

  private var properties: [ChatValue] { batch["properties"].items }

  var body: some View {
    if batch["suggestion"]["state"].text == "manual_required" {
      let words = contactsText("import.columnsFailed").components(separatedBy: "<again>")
      Text(words[0])
      if words.count > 1 {
        Button(contactsPlainWords(words[1]).trimmingCharacters(in: CharacterSet(charactersIn: ". ")), action: suggest)
          .disabled(busy)
      }
    } else {
      Text(contactsText("import.columnsIntro"))
    }
    if batch["sheets"].items.count > 1 || batch["selection"]["headerRow"].count > 1 { sheet }
    ForEach(batch["columns"].items, id: \.self) { column in columnRow(column) }
    ForEach(problems, id: \.self) { Text($0).foregroundStyle(.secondary) }
    if let back { Button(contactsText("add.review.back"), action: back).disabled(busy) }
    Button(contactsText("add.continue")) { save(mappings) }
      .disabled(busy || batch["columns"].items.isEmpty || !problems.isEmpty)
  }

  @ViewBuilder private var sheet: some View {
    Picker(contactsText("import.sheet"), selection: $worksheet) {
      ForEach(batch["sheets"].items, id: \.self) { Text($0["name"].text).tag($0["name"].text) }
    }
    Stepper(contactsText("import.headerRow") + " · " + String(headerRow), value: $headerRow, in: 1...10000)
    ContactsImportHint(text: contactsText("import.headerHelp"))
    Button(contactsText("import.changeSheet")) { preview(worksheet, headerRow) }.disabled(busy)
  }

  @ViewBuilder private func columnRow(_ column: ChatValue) -> some View {
    let index = column["index"].count
    let header = column["header"].text.trimmingCharacters(in: .whitespacesAndNewlines)
    Picker(
      header.isEmpty ? contactsFill("import.unnamedColumn", ["number": String(index + 1)]) : header,
      selection: Binding(get: { chosen[index] ?? "" }, set: { chosen[index] = $0 })
    ) {
      Text(contactsText("import.leaveOut")).tag("")
      ForEach(properties.filter { fillable($0) || chosen.values.contains($0["key"].text) }, id: \.self) { property in
        Text(needed(property) ? property.label + " · " + contactsText("import.needed") : property.label)
          .tag(property["key"].text)
      }
      Text(contactsText("import.newDetail")).tag(importNewDetail)
    }.disabled(busy)
    if let value = example(index) {
      ContactsImportHint(text: contactsText("import.example") + ": " + value)
    }
    if chosen[index] == importNewDetail {
      TextField(
        contactsText("import.newDetailName"),
        text: Binding(get: { labels[index] ?? "" }, set: { labels[index] = String($0.prefix(200)) }))
    }
  }

  private func example(_ index: Int) -> String? {
    for row in batch["sample"].items {
      let values = row["values"].items
      guard index < values.count else { continue }
      var text = values[index].text
      if case let .number(number) = values[index] { text = number.formatted(.number.grouping(.never)) }
      if case let .flag(flag) = values[index] { text = String(flag) }
      if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return text }
    }
    return nil
  }

  /// A field the CRM needs a column for: the person's name, or a required field with no default.
  private func needed(_ property: ChatValue) -> Bool {
    property["isName"].yes || property["required"].yes && !property["hasDefault"].yes
  }

  private func fillable(_ property: ChatValue) -> Bool {
    property["writable"].yes && property["type"].text != "unsupported"
  }

  private func label(_ index: Int) -> String {
    (labels[index] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
  }

  /// Every problem with the mapping in the words a person fixes it by; none means it can be saved.
  private var problems: [String] {
    var found: [String] = []
    let indexes = batch["columns"].items.map { $0["index"].count }
    let keys = Set(indexes.compactMap { chosen[$0] })
    for property in properties where needed(property) && !keys.contains(property["key"].text) {
      found.append(property["isName"].yes ? contactsText("import.mappingErrors.name")
        : contactsFill("import.mappingErrors.needed", ["field": property.label]))
    }
    // A name may be split over columns; every other field takes one.
    let names = properties.filter { $0["type"].text == "personal_name" && !$0["multi"].yes }
    let joined = Set(names.map { $0["key"].text })
    var seen: Set<String> = [], twice: Set<String> = []
    for index in indexes {
      let key = chosen[index] ?? ""
      if key.isEmpty || joined.contains(key) || key == importNewDetail && label(index).isEmpty { continue }
      let identity = key == importNewDetail ? newKey(label(index), index) : key
      if !seen.insert(identity).inserted && twice.insert(identity).inserted {
        let field = key == importNewDetail ? label(index) : properties.first { $0["key"].text == key }?.label ?? key
        found.append(contactsFill("import.mappingErrors.twice", ["field": field]))
      }
    }
    if indexes.contains(where: { chosen[$0] == importNewDetail && label($0).isEmpty }) {
      found.append(contactsText("import.mappingErrors.unnamed"))
    }
    let unfillable = indexes.contains { index in
      let key = chosen[index] ?? ""
      return !key.isEmpty && key != importNewDetail && !properties.contains { $0["key"].text == key && fillable($0) }
    }
    if found.isEmpty && unfillable { found.append(contactsText("import.mappingErrors.invalid")) }
    return found
  }

  /// A structural key for an explicit human label; it never infers what a column means.
  private func newKey(_ label: String, _ column: Int) -> String {
    let folded = label.folding(options: .diacriticInsensitive, locale: Locale(identifier: "en_US_POSIX")).lowercased()
    let slug = folded.replacingOccurrences(of: "[^a-z0-9]+", with: "_", options: .regularExpression)
      .trimmingCharacters(in: CharacterSet(charactersIn: "_"))
    if slug.range(of: "^[a-z]", options: .regularExpression) != nil {
      return slug.count > 1 ? String(slug.prefix(63)) : slug + "_field"
    }
    var hash: UInt32 = 2166136261
    for scalar in label.unicodeScalars { hash = (hash ^ scalar.value) &* 16777619 }
    return "field_\(column + 1)_" + String(hash, radix: 16)
  }

  private var mappings: [[String: Any]] {
    batch["columns"].items.map { column in
      let index = column["index"].count, key = chosen[index] ?? ""
      var destination = key.isEmpty ? ["kind": "ignore"] : ["kind": "existing", "key": key]
      if key == importNewDetail {
        let previous = batch["mappings"].items.first { $0["column"].count == index }?["destination"]
        let kept = previous?["kind"].text == "new" && previous?["label"].text == label(index)
        destination = [
          "kind": "new", "label": label(index),
          "key": kept ? previous?["key"].text ?? "" : newKey(label(index), index)
        ]
      }
      return ["column": index, "destination": destination]
    }
  }
}
