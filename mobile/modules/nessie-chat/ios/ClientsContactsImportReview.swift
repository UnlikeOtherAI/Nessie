import SwiftUI

/// The people a reading found, each with a tick; a row that cannot be added says why instead.
struct ContactsImportReview: View {
  let api: ChatAPI
  let batch: ChatValue
  let people: [ChatValue]
  let blank: Int
  let source: String
  let lists: [ChatValue]
  @Binding var list: String
  @Binding var unticked: Set<Int>
  @Binding var busy: Bool
  let made: (ChatValue) -> Void
  let remap: () -> Void
  let add: ([Int]) -> Void
  @State private var query = ""
  @State private var onlyProblems = false

  private var eligible: [Int] { people.filter { $0["issue"] == .null }.map { $0["ordinal"].count } }
  private var selected: [Int] { eligible.filter { !unticked.contains($0) }.sorted() }
  private var matching: [ChatValue] {
    let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
    return people.filter { person in
      (!onlyProblems || person["issue"] != .null) && (needle.isEmpty
        || ([person["name"].text] + details(person)).contains { $0.localizedCaseInsensitiveContains(needle) })
    }
  }

  var body: some View {
    Text(contactsCount("add.review.title", people.count, ["source": source])).font(.headline)
    ContactsImportHint(text: contactsText(list.isEmpty ? "add.review.text" : "add.review.textList"))
    if blank > 0 { ContactsImportHint(text: contactsCount("add.review.blank", blank)) }
    if people.count > eligible.count {
      Toggle(contactsCount("add.review.problems", people.count - eligible.count), isOn: $onlyProblems)
    }
    columnsUsed
    Button(contactsText("add.review.columnsChangeLabel"), action: remap).disabled(busy)
    if people.count >= 8 { TextField(contactsText("add.review.search"), text: $query) }
    ContactsImportHint(text: contactsFill(
      "add.review.ticked", ["ticked": String(selected.count), "total": String(eligible.count)]))
    if eligible.count > 1 {
      HStack {
        Button(contactsText("add.review.tickAll")) { unticked = [] }
        Spacer()
        Button(contactsText("add.review.untickAll")) { unticked = Set(eligible) }
      }.disabled(busy).buttonStyle(.borderless)
    }
    if matching.isEmpty { ContactsImportHint(text: contactsText("add.review.noMatch")) }
    ForEach(matching, id: \.self) { person in row(person) }
    ContactsDestinationList(api: api, lists: lists, selected: $list, busy: $busy, made: made).disabled(busy)
    Button(addLabel) { add(selected) }.disabled(busy || selected.isEmpty)
  }

  private var addLabel: String {
    if selected.isEmpty { return contactsText("add.review.addNone") }
    guard let name = lists.first(where: { $0.id == list })?.label else {
      return contactsCount("add.review.add", selected.count)
    }
    return contactsFill("add.review.addToList", ["shown": String(selected.count), "list": name])
  }

  private func details(_ person: ChatValue) -> [String] { person["details"].items.map(\.text) }

  @ViewBuilder private func row(_ person: ChatValue) -> some View {
    let ordinal = person["ordinal"].count
    let name = person["name"].text.isEmpty ? contactsText("add.review.noName") : person["name"].text
    if person["issue"] == .null {
      Toggle(isOn: Binding(
        get: { !unticked.contains(ordinal) },
        set: { yes in if yes { unticked.remove(ordinal) } else { unticked.insert(ordinal) } }
      )) {
        VStack(alignment: .leading) {
          Text(name)
          Text(details(person).joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
        }
      }.disabled(busy)
    } else {
      VStack(alignment: .leading) {
        Text(name)
        Text(([reason(person["issue"])] + details(person)).joined(separator: " · "))
          .font(.caption).foregroundStyle(.secondary)
      }
    }
  }

  private func reason(_ issue: ChatValue) -> String {
    let field = batch["properties"].items.first { $0["key"].text == issue["propertyKey"].text }?.label ?? ""
    return [contactsImportCode(issue["code"].text), field].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  /// Which fields come from the columns, and which columns are left behind.
  @ViewBuilder private var columnsUsed: some View {
    let used = usedColumns()
    if !used.fields.isEmpty {
      ContactsImportHint(text: contactsFill("add.review.columns", ["fields": used.fields.joined(separator: ", ")]))
    }
    if !used.unused.isEmpty {
      ContactsImportHint(
        text: contactsFill("add.review.columnsUnused", ["headers": used.unused.joined(separator: ", ")]))
    }
  }

  private func usedColumns() -> (fields: [String], unused: [String]) {
    var keys: [String] = [], fields: [String: String] = [:], unused: [String] = []
    for mapping in batch["mappings"].items.sorted(by: { $0["column"].count < $1["column"].count }) {
      let destination = mapping["destination"], key = destination["key"].text
      if destination["kind"].text == "ignore" {
        let index = mapping["column"].count
        let header = batch["columns"].items.first { $0["index"].count == index }?["header"].text ?? ""
        unused.append(header.isEmpty ? contactsFill("import.unnamedColumn", ["number": String(index + 1)]) : header)
        continue
      }
      if fields[key] == nil { keys.append(key) }
      fields[key] = destination["kind"].text == "new" ? destination["label"].text
        : batch["properties"].items.first { $0["key"].text == key }?.label ?? key
    }
    return (keys.compactMap { fields[$0] }, unused)
  }
}
