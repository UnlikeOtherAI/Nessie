import SwiftUI

/// A staged import stays addressable by its batch ID. Reading it happens by itself because nothing is
/// written; only Add or Resume writes CRM records. Closing the sheet stops issuing execution pages.
struct ContactsImport: View {
  let api: ChatAPI
  let location: ContactsRoute
  let lists: [ChatValue]
  let authority: ChatValue
  let navigate: (String) -> Void
  @State private var batch: ChatValue = .null
  @State private var byHand = false
  @State private var people: [ChatValue] = []
  @State private var blank = 0
  @State private var unticked: Set<Int> = []
  @State private var list = ""
  @State private var made: [ChatValue] = []
  @State private var mapping = false
  @State private var busy = false
  @State private var adding = false
  @State private var work: Task<Void, Never>?
  @State private var pause = false
  @State private var error = ""
  @State private var lost = ""
  @State private var discard = false
  private let root = "/api/v1/comms/customer-imports"
  private var path: String { root + "/" + contactsID(batch.id) }
  private var state: String { batch["state"].text }
  private var allLists: [ChatValue] { lists + made.filter { new in !lists.contains { $0.id == new.id } } }

  /// Where the import stands, read off the batch alone, as the web's lifecycle does.
  private var phase: String {
    if batch == .null { return "choose" }
    if state == "reading" || state == "source" { return "reading" }
    if ["completed", "cancelled", "expired"].contains(state) { return "done" }
    let counts = batch["counts"]
    if state == "importing" || !batch["rows"].items.isEmpty || counts["pending"].count < counts["total"].count {
      return counts["pending"].count >= 1 ? "adding" : "done"
    }
    if state == "ready" { return "adding" }
    return batch["mappingHash"].text.isEmpty || mapping ? "columns" : "review"
  }

  var body: some View {
    ThemedForm {
      if !lost.isEmpty {
        Text(lost)
      } else if batch == .null && location["importId"].isEmpty {
        ContactsImportSources(api: api, busy: busy, byHand: { byHand = true }, run: run, start: start)
      } else if batch != .null {
        stage
      }
      if busy { ProgressView() }
      if !error.isEmpty {
        Text(error).foregroundStyle(.red)
        if !location["importId"].isEmpty && lost.isEmpty {
          Button(contactsText("import.retry")) { run { try await restore() } }.disabled(busy)
        }
      }
    }
    .navigationTitle(contactsText("add.title"))
    .toolbar {
      Button(contactsText(phase == "done" ? "add.done.close" : "add.close")) { close() }
        .disabled(busy && !adding)
    }
    .interactiveDismissDisabled()
    .sheet(isPresented: $byHand) {
      ContactsRecordEditor(api: api, authority: authority, contact: .null, listID: location["list"]) { route in
        byHand = false
        if let route { navigate(route) }
      }
    }
    .task {
      list = location["list"]
      if !location["importId"].isEmpty { run { try await restore() } }
    }
    .onDisappear { pause = true; work?.cancel() }
    .confirmationDialog(contactsText("add.adding.discard"), isPresented: $discard, titleVisibility: .visible) {
      Button(contactsText("add.adding.discard"), role: .destructive) {
        run {
          batch = try await api.get(path + "/cancel", "POST", [:])
          navigate(location.updating(["importId": "", "add": "", "pauseImport": ""]))
        }
      }
    }
  }

  @ViewBuilder private var stage: some View {
    let source = batch["source"]
    if phase != "review" { Text(sourceName) }
    if phase != "reading" && !notice.isEmpty { Text(notice).foregroundStyle(.orange) }
    switch phase {
    case "reading":
      let kind = ["upload", "document"].contains(source["kind"].text) ? "file" : source["kind"].text
      Text(contactsFill("add.reading." + kind, ["name": source["filename"].text]))
      if batch["reading"]["rows"].count >= 1 {
        ContactsImportHint(text: contactsCount("add.reading.soFar", batch["reading"]["rows"].count))
      }
    case "done":
      ContactsImportDone(
        api: api, path: path, batch: batch, lists: allLists, busy: busy, run: run, update: { batch = $0 },
        open: navigate, openList: { navigate(contactsURL(location.path, ["view": "people", "list": $0])) })
    case "adding": addingStage
    case "columns":
      ContactsImportColumns(
        batch: batch, busy: busy,
        preview: { sheet, header in
          run { batch = try await api.get(path + "/preview", "POST", ["sheet": sheet, "headerRow": header]) }
        },
        suggest: { run { batch = try await api.get(path + "/suggest", "POST", [:]) } },
        back: batch["mappingHash"].text.isEmpty ? nil : { mapping = false },
        save: { mappings in
          run {
            batch = try await api.get(path + "/mapping", "PUT", ["mappings": mappings])
            try await readPeople(); mapping = false
          }
        }
      ).id(batch)
    default:
      ContactsImportReview(
        api: api, batch: batch, people: people, blank: blank, source: sourceName, lists: allLists,
        list: $list, unticked: $unticked, busy: $busy, made: { made.append($0) },
        remap: { mapping = true }, add: add)
    }
    if phase != "done" {
      Button(contactsText("add.adding.discard"), role: .destructive) { discard = true }.disabled(busy)
    }
  }

  @ViewBuilder private var addingStage: some View {
    let total = batch["counts"]["total"].count, done = total - batch["counts"]["pending"].count
    Text(adding ? contactsCount("add.adding.title", total) : contactsText("add.adding.pausedTitle")).font(.headline)
    ContactsImportHint(text: contactsText(adding ? "add.adding.text" : "add.adding.pausedText"))
    ProgressView(value: Double(done), total: Double(max(1, total)))
    Text(contactsFill("add.adding.progress", ["added": String(done), "total": String(total)]))
    if adding {
      Button(contactsText("import.pause")) { pause = true }
    } else {
      Button(contactsText("import.resume")) { run { try await begin() } }.disabled(busy)
    }
  }

  private var sourceName: String {
    let source = batch["source"]
    if !source["filename"].text.isEmpty { return source["filename"].text }
    if !source["label"].text.isEmpty { return source["label"].text }
    switch source["kind"].text {
    case "text": return contactsText("add.theText")
    case "linkedin": return "LinkedIn"
    case "mailchimp": return "Mailchimp"
    default: return source["kind"].text
    }
  }

  /// Why an import is standing still, by its code; the server's own message is never shown.
  private var notice: String {
    let stopped = ["blocked", "approval_required", "input_required", "denied", "cancelled", "expired"].contains(state)
    guard batch["notice"] != .null || stopped else { return "" }
    let code = batch["notice"]["code"].text
    if code == "UNCERTAIN_WRITES" { return contactsText("import.uncertainCaution") }
    if stopped && state != "blocked" { return contactsText("import.states." + state) }
    return code.isEmpty ? contactsText("import.states.blocked") : contactsImportCode(code)
  }

  @MainActor private func close() {
    pause = true
    let ended = phase == "done" || batch.id.isEmpty
    navigate(location.updating([
      "importId": ended ? "" : batch.id, "add": "", "pauseImport": ended ? "" : "1"
    ]))
  }

  private func start(_ source: [String: Any]) async throws {
    guard authority["teamId"].text == api.teamID else {
      throw ChatFailure(message: contactsText("contacts.unavailable"))
    }
    let created = try await api.get(root, "POST", [
      "source": source, "teamId": api.teamID, "destinationConfirmed": true
    ])
    navigate(location.updating(["importId": created.id, "add": "", "pauseImport": ""]))
  }

  private func restore() async throws {
    let restored = try await api.get(root + "/" + contactsID(location["importId"]))
    guard restored["teamId"].text == api.teamID else {
      navigate(location.updating(["importId": "", "pauseImport": "", "add": ""]))
      return
    }
    batch = restored
    if !batch["listId"].text.isEmpty { list = batch["listId"].text }
    while state == "reading" {
      try Task.checkCancellation()
      batch = try await api.get(path + "/read", "POST", [:])
    }
    if state == "source" { batch = try await api.get(path + "/prepare", "POST", [:]) }
    if phase == "review" { try await readPeople() }
  }

  private func readPeople() async throws {
    var cursor = 0
    var rows: [ChatValue] = []
    var empty = 0
    repeat {
      let result = try await api.get(path + "/people?afterOrdinal=" + String(cursor))
      rows += result["people"].items
      empty = result["blank"].count
      let next = result["nextCursor"].count
      guard next == 0 || next > cursor else { throw ChatFailure(message: contactsText("contacts.loadFailed")) }
      cursor = next
    } while cursor > 0 && !Task.isCancelled
    try Task.checkCancellation()
    people = rows; blank = empty; unticked = []
  }

  @MainActor private func add(_ included: [Int]) {
    run {
      let chosen: Any = list.isEmpty ? NSNull() : list
      batch = try await api.get(path + "/choice", "PUT", ["includedOrdinals": included, "listId": chosen])
      try await begin()
    }
  }

  /// Writes what is left: a blocked import asks for its next page, any other is confirmed first.
  private func begin() async throws {
    let resumesBlocked = state == "blocked" && phase == "adding" && !batch["mappingHash"].text.isEmpty
    if !resumesBlocked && !["ready", "importing"].contains(state) {
      batch = try await api.get(path + "/confirm", "POST", [:])
      guard ["ready", "importing"].contains(state) else { return }
    }
    pause = false
    adding = true
    defer { adding = false }
    repeat {
      try Task.checkCancellation()
      batch = try await api.get(path + "/execute-next-page", "POST", ["mappingHash": batch["mappingHash"].text])
    } while !pause && ["ready", "importing"].contains(state) && batch["counts"]["pending"].count >= 1
  }

  @MainActor private func run(_ operation: @escaping @MainActor () async throws -> Void) {
    guard !busy else { return }
    busy = true; error = ""
    work = Task { @MainActor in
      defer { busy = false }
      do { try await operation() } catch {
        guard !Task.isCancelled else { return }
        self.error = contactsImportFailure(error)
        if contactsImportContextLost(error) { lost = self.error; batch = .null; people = []; self.error = "" }
      }
    }
  }
}
