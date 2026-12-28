import SwiftUI

/// One item of a batch job: what it does, what came of it, and its editor (`BatchItem.tsx`).
struct AutoBatchItem: View {
  static let editableStates = ["pending", "failed", "blocked_dependency"]

  let session: AdminSession
  let jobID: String
  let itemID: String
  let editable: Bool
  @ObservedObject var saver: AutoSaver
  let select: (String) -> Void
  let changed: () -> Void
  let close: () -> Void
  @StateObject private var query = AutoQuery()
  @StateObject private var work = AutoWork()
  @State private var editing = false

  private var path: String {
    "/api/v1/tasks/task-sets/" + Auto.segment(jobID) + "/items/" + Auto.segment(itemID)
  }

  var body: some View {
    Group {
      if editing, let item = query.data, canEdit(item) {
        AutoBatchItemEditor(session: session, jobID: jobID, item: item, saver: saver, work: work, changed: changed) {
          editing = false
          Task { await query.reload(session) }
        }
      } else {
        AutoItems(items: items)
      }
    }
    .task(id: path) { await query.load(session, path) }
  }

  private func canEdit(_ item: ChatValue) -> Bool {
    editable && Self.editableStates.contains(item["status"].text)
  }

  private var items: [AutoItem] {
    let failed = adminText("taskSets.item.loadError")
    if let pending = query.state(session, failed) { return pending }
    guard let item = query.data, item.id == itemID else { return [.empty("missing", failed)] }
    let status = item["status"].text
    var items: [AutoItem] = [.row("status", adminText("taskSets.statuses." + status), detail: adminText(
      "taskSets.item.updated",
      ["date": Auto.stamp(item["statusChangedAt"].text), "count": String(item["attempts"].count)]))]
    if let source = Auto.filled(item["sourceLocator"].text) { items.append(.notice("source", source)) }
    if let reason = Auto.filled(item["reason"].text) {
      items.append(.notice("reason", AutoBatchWords.reason(reason), .warning))
    }
    items.append(.row("prompt", adminText("taskSets.item.instructions"), detail: item["prompt"].text))
    if item["input"] != .null {
      items.append(.row("input", adminText("taskSets.item.input"), detail: Auto.pretty(item["input"])))
    }
    for (index, id) in Auto.strings(item["dependencies"]).enumerated() {
      items.append(.row(
        "prerequisite-" + id, adminText("taskSets.item.openPrerequisite", ["number": String(index + 1)])
      ) { select(id) })
    }
    if item["result"] != .null {
      items.append(.row("result", adminText("taskSets.item.result"), detail: item["result"].text))
    }
    if let output = Auto.filled(item["outputPageId"].text) {
      items.append(.row("output", adminText("taskSets.item.openResult")) { session.open(Auto.document(output)) })
    }
    if editable, ["failed", "blocked_dependency"].contains(status) {
      items.append(.button(
        "retry", adminText("taskSets.item.retry"), primary: true, disabled: work.busy) { act("retry") })
      items.append(.button("skip", adminText("taskSets.item.skip"), disabled: work.busy) { act("skip") })
    }
    if let error = work.error { items.append(.notice("error", error, .danger)) }
    if canEdit(item) {
      items.append(.button("edit", adminText("taskSets.item.edit"), disabled: work.busy) { editing = true })
    }
    items.append(.button("close", adminText("common.close"), run: close))
    return items
  }

  private func act(_ action: String) {
    work.run(action, session, fallback: adminText("taskSets.item.updateError")) {
      try await session.post(
        "/api/v1/tasks/task-sets/" + Auto.segment(jobID) + "/actions", ["action": action, "itemId": itemID])
      await query.reload(session)
      changed()
    }
  }
}

/// The instructions, input and prerequisites of an item. A new one is added with one button; an existing one saves
/// as it changes (`useTaskItemForm`).
struct AutoBatchItemEditor: View {
  let session: AdminSession
  let jobID: String
  let item: ChatValue?
  @ObservedObject var saver: AutoSaver
  let changed: () -> Void
  let close: () -> Void
  @State private var prompt: String
  @State private var json: Bool
  @State private var input: String
  @State private var dependencies: [String]
  @State private var touched: Set<String> = []
  @State private var attempted = false
  @State private var key = UUID().uuidString.lowercased()
  @StateObject private var earlier = AutoPages()
  @ObservedObject var work: AutoWork

  init(
    session: AdminSession, jobID: String, item: ChatValue?, saver: AutoSaver, work: AutoWork,
    changed: @escaping () -> Void, close: @escaping () -> Void
  ) {
    self.session = session
    self.jobID = jobID
    self.item = item
    self.saver = saver
    self.work = work
    self.changed = changed
    self.close = close
    let given = item?["input"] ?? .null
    var isText = given == .null
    if case .string = given { isText = true }
    _prompt = State(initialValue: item?["prompt"].text ?? "")
    _json = State(initialValue: !isText)
    _input = State(initialValue: given == .null ? "" : Auto.pretty(given))
    _dependencies = State(initialValue: Auto.strings(item?["dependencies"] ?? .null))
  }

  private var base: String { "/api/v1/tasks/task-sets/" + Auto.segment(jobID) + "/items" }
  private var blank: Bool { prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  /// The input as the API takes it; nil while JSON does not parse yet.
  private var value: ChatValue? {
    json && !input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? Auto.parse(input) : .string(input)
  }

  var body: some View {
    AutoItems(items: items)
      .disabled(item == nil && work.busy)
      .task(id: earlier.path(base)) { await earlier.load(session, earlier.path(base)) }
  }

  private var items: [AutoItem] {
    let missing: String? = !blank ? nil : item != nil ? adminText("taskSets.item.instructionsRequired")
      : attempted ? adminText("taskSets.item.addInstructionsRequired") : nil
    var items: [AutoItem] = [
      .field("prompt", adminText("taskSets.item.instructions"), AutoField(
        value: prompt, area: true, error: missing, required: true, limit: 32000,
        change: { next in
          prompt = next
          edited("prompt", typed: true)
        })),
      .select("type", adminText("taskSets.item.inputType"), json ? "json" : "text", [
        ("text", adminText("taskSets.item.text")), ("json", adminText("taskSets.item.json"))
      ]) { next in
        json = next == "json"
        edited("input")
      },
      .field("input", adminText("taskSets.item.inputData"), AutoField(
        value: input, area: true, error: value == nil ? adminText("taskSets.item.jsonInvalid") : nil, verbatim: json,
        change: { next in
          input = next
          edited("input", typed: true)
        })),
      .heading("prerequisites", adminText("taskSets.item.addPrerequisite"),
        detail: adminText("taskSets.item.dependencyHelp"))
    ]
    items += earlierItems
    if !dependencies.isEmpty {
      items.append(.heading("selected", adminText("taskSets.item.selectedPrerequisites")))
    }
    for id in dependencies {
      let named = earlier.rows.first { $0.id == id }?["prompt"].text ?? ""
      let title = named.isEmpty ? adminText("taskSets.item.itemId", ["id": String(id.prefix(8))]) : named
      items.append(.row("remove-" + id, title, menu: [
        AutoChoice("remove", adminText("taskSets.item.remove"), danger: true) {
          dependencies.removeAll { $0 == id }
          edited("dependencies")
        }
      ]))
    }
    if item == nil {
      if let error = work.error { items.append(.notice("failure", error, .danger)) }
      items.append(.button(
        "create", work.busy ? adminText("taskSets.item.adding") : adminText("taskSets.item.add"), primary: true,
        disabled: work.busy || value == nil, run: create))
      items.append(.button("close", adminText("common.cancel"), disabled: work.busy, run: close))
    } else {
      items += saver.status(session)
      items.append(.button("close", adminText("common.close")) {
        saver.flush()
        close()
      })
    }
    return items
  }

  private var earlierItems: [AutoItem] {
    if let pending = earlier.state(session, adminText("taskSets.item.earlierError"), prefix: "earlier-") {
      return pending
    }
    let before = item?["sequence"].count ?? .max
    let options = earlier.rows.filter { $0["sequence"].count < before && !dependencies.contains($0.id) }
    return options.map { row in
      let content = Auto.filled(row["sourceLocator"].text) ?? String(row["prompt"].text.prefix(80))
      return .button("add-" + row.id, adminText(
        "taskSets.item.itemSequence", ["sequence": String(row["sequence"].count), "content": content])) {
        dependencies.append(row.id)
        edited("dependencies")
      }
    } + earlier.pager("earlier-pager")
  }

  /// An existing item is saved now, or when typing rests. It keeps what it had while the change does not hold.
  private func edited(_ field: String, typed: Bool = false) {
    touched.insert(field)
    guard let item else { return }
    guard !blank, let value else { return saver.forget() }
    var patch: [String: Any] = [:]
    if touched.contains("prompt") { patch["prompt"] = prompt }
    if touched.contains("input") { patch["input"] = Auto.raw(value) }
    if touched.contains("dependencies") { patch["dependencies"] = dependencies }
    let path = base + "/" + Auto.segment(item.id)
    saver.save(typed: typed) {
      try await session.patch(path, patch)
      changed()
    }
  }

  private func create() {
    guard let value else { return }
    guard !blank else { attempted = true; return }
    let entry: [String: Any] = [
      "clientKey": key, "prompt": prompt, "dependencies": dependencies, "input": Auto.raw(value)
    ]
    work.run("create", session) {
      try await session.post(base, ["items": [entry]])
      changed()
      close()
    }
  }
}
