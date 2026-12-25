import SwiftUI
import UniformTypeIdentifiers

/// How many are in and where, how many already were, and, on request, one receipt for every row.
struct ContactsImportDone: View {
  let api: ChatAPI
  let path: String
  let batch: ChatValue
  let lists: [ChatValue]
  let busy: Bool
  let run: ContactsImportRun
  let update: (ChatValue) -> Void
  let open: (String) -> Void
  let openList: (String) -> Void
  @State private var seeing = false
  @State private var report: ContactsImportReport?
  @State private var exporting = false
  @State private var exportFailed = ""

  var body: some View {
    let counts = batch["counts"]
    let added = counts["imported"].count, existing = batch["existingRows"].count
    let notAdded = max(0, counts["total"].count - added - existing)
    let list = lists.first { $0.id == batch["listId"].text }
    Text(added == 0 ? contactsText("add.done.titleNone") : contactsCount("add.done.title", added)).font(.headline)
    let words = summary(added: added, existing: existing, list: list)
    if !words.isEmpty { Text(words) }
    if notAdded > 0 { Text(contactsCount("add.done.notAdded", notAdded)).foregroundStyle(.orange) }
    Button(contactsText(seeing ? "add.review.back" : "add.done.seeWhich")) { seeing.toggle() }
    if let list { Button(contactsFill("add.done.openList", ["list": list.label])) { openList(list.id) } }
    if seeing { receipts }
  }

  private func summary(added: Int, existing: Int, list: ChatValue?) -> String {
    let place = added == 0 ? "" : list.map { contactsFill("add.done.inList", ["list": $0.label]) }
      ?? contactsText("add.done.inContacts")
    let already = existing == 0 ? "" : contactsCount(
      list == nil ? "add.done.existing" : "add.done.existingList", existing, ["list": list?.label ?? ""])
    return [place, already].filter { !$0.isEmpty }.joined(separator: " ")
  }

  @ViewBuilder private var receipts: some View {
    let counts = batch["counts"]
    Text(contactsFill("import.totalRows", ["count": String(counts["total"].count)]))
    ContactsImportHint(text: ["imported", "skipped", "invalid", "failed", "uncertain", "pending"].map {
      contactsText("import.outcomes." + $0) + ": " + String(counts[$0].count)
    }.joined(separator: " · "))
    ForEach(batch["rows"].items, id: \.self) { row in receipt(row) }
    if batch["nextRowCursor"].count >= 1 {
      Button(contactsText("profiles.showMore")) {
        run {
          let more = try await api.get(path + "?afterOrdinal=" + String(batch["nextRowCursor"].count))
          if case var .object(fields) = more {
            fields["rows"] = .array(batch["rows"].items + more["rows"].items)
            update(.object(fields))
          }
        }
      }.disabled(busy)
    }
    Button(contactsText("import.downloadIssues")) {
      run {
        report = ContactsImportReport(data: try await api.bytes(path + "/issues.csv"))
        exporting = true
      }
    }
    .disabled(busy)
    .fileExporter(
      isPresented: $exporting, document: report, contentType: .commaSeparatedText, defaultFilename: "contacts"
    ) { result in
      if case let .failure(failure) = result { exportFailed = failure.localizedDescription }
      report = nil
    }
    if !exportFailed.isEmpty { Text(exportFailed).foregroundStyle(.red) }
  }

  @ViewBuilder private func receipt(_ row: ChatValue) -> some View {
    let field = batch["properties"].items.first { $0["key"].text == row["propertyKey"].text }?.label
      ?? row["propertyKey"].text
    let reason = row["code"].text.isEmpty ? ""
      : [contactsImportCode(row["code"].text), field].filter { !$0.isEmpty }.joined(separator: " · ")
    VStack(alignment: .leading) {
      Text(contactsText("import.sourceRow") + " " + String(row["ordinal"].count) + " · "
        + contactsText("import.outcomes." + row["outcome"].text))
      if !reason.isEmpty { Text(reason).font(.caption).foregroundStyle(.secondary) }
    }
    if row["recordKey"] != .null {
      Button(contactsText("import.openRecord")) { open(personRoute(row["recordKey"])) }
    } else if row["retryEligible"].yes {
      Button(contactsText("import.retryRow")) {
        run {
          update(try await api.get(path + "/retry-row", "POST", [
            "mappingHash": batch["mappingHash"].text, "ordinal": row["ordinal"].count
          ]))
        }
      }.disabled(busy)
    }
  }
}

private struct ContactsImportReport: FileDocument {
  static var readableContentTypes: [UTType] { [.commaSeparatedText] }
  let data: Data
  init(data: Data) { self.data = data }
  init(configuration: ReadConfiguration) throws {
    guard let contents = configuration.file.regularFileContents else { throw CocoaError(.fileReadCorruptFile) }
    data = contents
  }
  func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
    FileWrapper(regularFileWithContents: data)
  }
}
