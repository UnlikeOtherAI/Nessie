import SwiftUI

struct RecordsPerson: View {
  let api: ChatAPI
  let scope: RecordsScope
  let record: ChatValue
  let schema: ChatValue
  let overview: Bool
  let address: RecordsAddress
  let select: (String) -> Void
  let navigate: (String) -> Void
  @State private var timeline: [ChatValue] = []
  @State private var links: [ChatValue] = []
  @State private var tasks: [ChatValue] = []
  @State private var moreTasks = false
  @State private var next = ""
  @State private var nextLinks = ""
  @State private var entry = ""
  @State private var loading = false
  @State private var error = ""
  private var base: String {
    scope.profile + "/objects/" + recordsSegment(scope.object) + "/records/" + recordsSegment(record.id) + "/journal"
  }
  private var reference: [String: String] {
    ["provider":scope.provider,"objectId":scope.object,"recordId":record.id]
  }
  var body: some View {
    Section {
      if !error.isEmpty { RecordsProblem(message: error, retry: { await load() }) }
      if overview {
        ForEach(schema["fields"].items.filter { f in
          !record["redactedKeys"].items.contains(f["key"]) && record["values"][f["key"].text] != .null &&
            (["phone","email"].contains(f["type"].text) || ["title","lifecycle_stage"].contains(f["key"].text))
        }, id: \.self) { f in
          LabeledContent(recordsFieldLabel(f), value: recordsReadable(record["values"][f["key"].text], field: f))
        }
        Button(recordsText("personJournal.editDetails")) { select("details") }
        ForEach(tasks, id: \.self) { row in
          RecordsFollowUp(task: row["task"]) { navigate("/comms/tasks/" + recordsSegment(row["task"].id)) }
        }
        if !loading && tasks.isEmpty && error.isEmpty {
          Text(recordsText(moreTasks ? "personJournal.moreFollowUps" : "personJournal.noFollowUps"))
        }
        Button(recordsText("personJournal.addFollowUp")) {
          navigate(recordsURL("/comms/tasks/new", reference.merging(["teamId":scope.team]) { _,v in v }))
        }
        Button(recordsText("personJournal.allFollowUps")) { select("tasks") }
      }
      Button(recordsText("personJournal.addNote")) {
        if overview {
          let timeline = RecordsAddress(address.section("timeline", default: "overview"))
          navigate(timeline.updating(["entry":"note"]))
        } else { entry = "note" }
      }
      if !overview { Button(recordsText("personJournal.logInteraction")) { entry = "call" } }
      if loading { ProgressView() }
      else if timeline.isEmpty && error.isEmpty { Text(recordsText("personJournal.empty")) }
      ForEach(overview ? Array(timeline.prefix(1)) : timeline, id: \.self) { row in
        VStack(alignment: .leading) {
          Text(kindLabel(row)).font(.caption).foregroundStyle(.secondary)
          Text(row["title"].text.isEmpty ? recordsText("personJournal.untitled") : row["title"].text).font(.headline)
          if let at = try? Date(row["occurredAt"].text, strategy: .iso8601) { Text(at.formatted()).font(.caption) }
          if !row["body"].text.isEmpty { Text(row["body"].text) }
          if row["redacted"].yes { Text(recordsText("personJournal.someRestricted")) }
          if !row["objectId"].text.isEmpty {
            Button(recordsText("recordLifecycle.openRecord")) { navigate(scope.detail(row["objectId"].text,row.id)) }
          }
        }
      }
      if overview {
        Button(recordsText("personJournal.openTimeline")) { select("timeline") }
        if !loading && links.isEmpty && error.isEmpty {
          Text(recordsText(nextLinks.isEmpty ? "personJournal.noRelationships" : "personJournal.moreRelationships"))
        }
        ForEach(links, id: \.self) { row in
          Button(row["relationship"].text + " · " + row.label) { navigate(scope.detail(row["objectId"].text,row["recordId"].text)) }
        }
        if !nextLinks.isEmpty { Button(recordsText("profiles.showMore")) { Task { await more(context: true) } } }
        Button(recordsText("personJournal.manageRelationships")) { select("relationships") }
      } else if !next.isEmpty {
        Button(recordsText("profiles.showMore")) { Task { await more(context: false) } }
      }
    }
    .disabled(loading)
    .task { await load() }
    .onChange(of: address["entry"], initial: true) { _, intent in
      guard !overview, intent == "note" else { return }
      entry = "note"
      navigate(address.updating([:], removing: ["entry"]))
    }
    .sheet(isPresented: Binding(get: { !entry.isEmpty }, set: { if !$0 { entry = "" } })) {
      RecordsJournalForm(api: api, schema: schema, path: base, kind: entry) {
        entry = ""
        Task { await load() }
      }
    }
  }
  private func kindLabel(_ row: ChatValue) -> String {
    let kind = row["kind"].text == "note" ? "note" : row["activityKind"].text
    let known = ["call","meeting","email","message","custom","note"].contains(kind)
    return recordsText("personJournal.kinds." + (known ? kind : "custom"))
  }
  @MainActor private func load() async {
    loading = true; error = ""
    defer { loading = false }
    do {
      let timelinePage = try await api.get(base + "/timeline?limit=20")
      try Task.checkCancellation()
      timeline = timelinePage["items"].items; next = timelinePage["nextCursor"].text
      if overview {
        let due = try await api.get(recordsURL("/api/v1/comms/tasks",
          reference.merging(["assignee":"all","state":"open","limit":"3"]) { _,v in v }))
        tasks = due["items"].items; moreTasks = due["meta"]["hasMore"].yes
        let context = try await api.get(base + "/context?limit=20")
        links = context["items"].items; nextLinks = context["nextCursor"].text
      }
    } catch { if !Task.isCancelled { self.error = recordsError(error) } }
  }
  @MainActor private func more(context: Bool) async {
    guard !loading else { return }
    loading = true
    defer { loading = false }
    do {
      let p = try await api.get(recordsURL(base + (context ? "/context" : "/timeline"),
        ["limit":"20","cursor":context ? nextLinks : next]))
      if context { links += p["items"].items; nextLinks = p["nextCursor"].text }
      else { timeline += p["items"].items; next = p["nextCursor"].text }
    } catch { self.error = recordsError(error) }
  }
}

private struct RecordsJournalForm: View {
  let api: ChatAPI
  let schema: ChatValue
  let path: String
  @State var kind: String
  let done: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var title = ""
  @State private var note = ""
  @State private var date = Date()
  @State private var attempt: [String: Any]?
  @State private var response: ChatValue = .null
  @State private var error = ""
  @State private var busy = false
  var body: some View {
    NavigationStack {
      ThemedForm {
        Section {
          Picker(recordsText("personJournal.kind"), selection: $kind) {
            ForEach(["note","call","meeting","email","message","custom"],id: \.self) {
              Text(recordsText("personJournal.kinds." + $0)).tag($0)
            }
          }
          TextField(recordsText("personJournal.title"),text: $title)
          if kind != "note" { DatePicker(recordsText("personJournal.when"),selection: $date) }
          TextField(recordsText("personJournal.body"),text: $note,axis: .vertical)
        }.disabled(attempt != nil)
        if !error.isEmpty { Text(error) }
        if response != .null {
          RecordsOutcome(result: response, confirm: { await save(confirm: true) }, cancel: { dismiss() })
        } else {
          Button(recordsText(kind == "note" ? "personJournal.saveNote" : "personJournal.saveInteraction")) {
            Task { await save(confirm: false) }
          }.disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || title.count > 300 ||
            note.count > 100_000 || (kind == "note" && note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
        }
      }.disabled(busy)
      .navigationTitle(recordsText(kind == "note" ? "personJournal.addNote" : "personJournal.logInteraction"))
      .toolbar { Button(recordsText("fields.cancel")) { dismiss() }.disabled(busy) }
    }.interactiveDismissDisabled(busy)
  }
  @MainActor private func save(confirm: Bool) async {
    guard !busy else { return }
    busy = true; error = ""
    defer { busy = false }
    do {
      if confirm {
        response = try await api.get(path + "/continue","POST",["continuation":response["continuation"].text,"confirmed":true])
      } else {
        let entry = ["kind":kind,"title":title,"body":note,"occurredAt":(kind == "note" ? Date() : date).ISO8601Format(),
          "idempotencyKey":UUID().uuidString]
        let body = attempt ?? ["authorityVersion":schema["authorityVersion"].text,"schemaVersion":schema["schemaVersion"].text,"entry":entry]
        attempt = body
        response = try await api.get(path,"POST",body)
      }
      if response["state"].text == "done" { done() }
    } catch { self.error = recordsError(error) }
  }
}
