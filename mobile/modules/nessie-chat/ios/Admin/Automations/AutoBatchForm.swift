import SwiftUI

/// A batch job's form. A new job has one button; an existing one saves as it changes (`BatchForm.tsx`).
struct AutoBatchForm: View {
  let session: AdminSession
  /// The job being edited; nil for a new one.
  let job: ChatValue?
  @ObservedObject var saver: AutoSaver
  let saved: (ChatValue) -> Void
  let close: () -> Void
  @State private var draft: AutoBatchDraft
  @State private var visible = false
  @State private var invalid: Set<String> = []
  @State private var written: ChatValue
  @StateObject private var processors = AutoQuery()
  @StateObject private var agents = AutoQuery()
  @StateObject private var channels = AutoQuery()
  @StateObject private var page = AutoQuery()
  @StateObject private var files = AutoDocumentPicker(.file)
  @StateObject private var folders = AutoDocumentPicker(.folder)
  @StateObject private var work = AutoWork()

  init(
    session: AdminSession, job: ChatValue?, saver: AutoSaver, saved: @escaping (ChatValue) -> Void,
    close: @escaping () -> Void
  ) {
    self.session = session
    self.job = job
    self.saver = saver
    self.saved = saved
    self.close = close
    let draft = job.map { AutoBatchDraft($0) } ?? AutoBatchDraft(query: session.query)
    _draft = State(initialValue: draft)
    _written = State(initialValue: draft.input)
  }

  private var locked: Bool { job.map { $0["totalItems"].count > 0 || $0["status"].text != "draft" } ?? false }
  /// A finished job is only edited to replace the receiver its delivery is blocked on.
  private var receiverOnly: Bool { job?["status"].text == "completed" }
  private var sourcePage: String { draft.source["pageId"].text }
  private var outputSpace: String { draft.output["spaceId"].text }

  var body: some View {
    Group {
      if job == nil {
        AutoScreen(session: session, title: adminText("taskSets.create.title"), items: items)
          .disabled(work.busy)
          .onAppear { visible = true }
          .onDisappear { visible = false }
      } else {
        AutoItems(items: items)
      }
    }
    .task { await processors.load(session, "/api/v1/tasks/task-sets/processors") }
    .task { await agents.load(session, "/api/v1/agents?scope=all") }
    .task(id: draft.receiver == .null) {
      if draft.receiver != .null { await channels.load(session, "/api/v1/messaging/channels") }
    }
    .task(id: sourcePage) {
      await page.load(session, sourcePage.isEmpty ? nil : "/api/v1/knowledge/pages/" + Auto.segment(sourcePage))
    }
    .task(id: files.spacesPath) { await files.spaces.load(session, files.spacesPath) }
    .task(id: files.pagesPath(sourceSpace)) { await files.pages.load(session, files.pagesPath(sourceSpace)) }
    .task(id: draft.kind == "journal" ? "" : folders.spacesPath) {
      if draft.kind != "journal" { await folders.spaces.load(session, folders.spacesPath) }
    }
    .task(id: folders.pagesPath(outputSpace)) {
      await folders.pages.load(session, folders.pagesPath(outputSpace))
    }
  }

  private func conversations(_ agentID: String) -> [ChatValue] {
    AutoBatchDraft.receiverChannels(
      channels.data?.items ?? [], agent: agents.data?.items.first { $0.id == agentID })
  }

  private var sourceSpace: String {
    page.data?.id == sourcePage && !sourcePage.isEmpty ? page.data?["spaceId"].text ?? "" : ""
  }

  // MARK: Changes

  private func change(typed: Bool = false, _ edit: (inout AutoBatchDraft) -> Void) {
    guard !work.busy else { return }
    edit(&draft)
    guard let job else {
      invalid.formIntersection(draft.invalid)
      return
    }
    invalid = draft.invalid
    guard invalid.isEmpty else { return saver.forget() }
    let input = draft.input
    saver.save(typed: typed) {
      let changed = Auto.fields(input).filter { written[$0.key] != $0.value }
      guard !changed.isEmpty else { return }
      let answer = try await session.patch(
        "/api/v1/tasks/task-sets/" + Auto.segment(job.id), Auto.body(.object(changed)))
      written = input
      saved(answer)
    }
  }

  private func create() {
    invalid = draft.invalid
    guard invalid.isEmpty else { return }
    let input = draft.input
    work.run("create", session) {
      let answer = try await session.post("/api/v1/tasks/task-sets", Auto.body(input))
      draft = AutoBatchDraft()
      if visible { saved(answer) }
    }
  }

  private func problem(_ field: String) -> String? {
    invalid.contains(field) ? adminText("taskSets.form.checkField") : nil
  }

  private func error(_ field: String) -> [AutoItem] {
    problem(field).map { [.notice(field + "-error", $0, .danger)] } ?? []
  }

  private func text(
    _ id: String, _ label: String, _ value: String, area: Bool = false, detail: String? = nil,
    required: Bool = false, disabled: Bool = false, limit: Int = 32000,
    _ apply: @escaping (inout AutoBatchDraft, String) -> Void
  ) -> AutoItem {
    .field(id, label, AutoField(
      value: value, area: area, detail: detail, error: problem(id), required: required, disabled: disabled,
      limit: limit, change: { next in change(typed: true) { apply(&$0, next) } }))
  }

  // MARK: Lines

  private var items: [AutoItem] {
    var items: [AutoItem] = receiverOnly
      ? [.notice("receiver-only", adminText("taskSets.form.receiverOnly"))] : workItems
    items += receiverItems
    if job == nil {
      if let error = work.error { items.append(.notice("error", error, .danger)) }
      items.append(.button(
        "create", work.busy ? adminText("taskSets.form.creating") : adminText("taskSets.create.submit"),
        primary: true, disabled: work.busy, run: create))
    } else {
      items += saver.status(session)
      items.append(.button("done", adminText("common.close"), run: close))
    }
    return items
  }

  private var workItems: [AutoItem] {
    var items: [AutoItem] = [
      text("name", adminText("taskSets.form.name"), draft.name, required: true, limit: 200) { $0.name = $1 },
      text("objective", adminText("taskSets.form.objective"), draft.objective, area: true, required: true) {
        $0.objective = $1
      },
      text("instructions", adminText("taskSets.form.instructions"), draft.instructions, area: true,
        detail: adminText("taskSets.form.instructionsHelp")) { $0.instructions = $1 }
    ]
    items += processorItems
    items += limitItems
    items += sourceItems
    items += outputItems
    return items
  }

  private var processorItems: [AutoItem] {
    let failed = adminText("taskSets.form.processorsError")
    if let pending = processors.state(session, failed, prefix: "processors-") { return pending + error("processor") }
    let all = processors.data?.items ?? []
    let options = all.filter { $0["setupUrl"].text.isEmpty || !$0["localInferenceBindingId"].text.isEmpty }
    let keys = ["provider", "model", "localInferenceBindingId", "modelSubscriptionId"]
    let selected = options.first { option in keys.allSatisfy { option[$0].text == draft.processor[$0].text } }
    var items: [AutoItem] = [
      .select(
        "processor", adminText("taskSets.form.processorModel"), selected?.id ?? "",
        [("", adminText("taskSets.form.chooseProcessor"))] + options.map { option in
          (option.id, Auto.joined([
            option["label"].text, option["resourceLabel"].text,
            option["available"].yes ? nil : adminText("taskSets.form.unavailable")
          ]))
        }
      ) { id in
        let option = options.first { $0.id == id }
        change { draft in
          var next = AutoBatchDraft.empty
          for key in keys {
            guard let value = option?[key], !value.text.isEmpty else { continue }
            next = Auto.setting(next, key, value)
          }
          draft.processor = next
        }
      },
      .notice("processor-help", Auto.joined(
        [adminText("taskSets.form.processorHelp"), selected?["reason"].text], "\n"))
    ]
    if all.contains(where: { $0["source"].text == "local" && !$0["setupUrl"].text.isEmpty }) {
      items.append(.row("setup", adminText("taskSets.form.localSetup")) { session.open("/admin/computers") })
    }
    return items + error("processor")
  }

  private var limitItems: [AutoItem] {
    [
      .select("search", adminText("taskSets.form.researchTools"), draft.search, [
        ("none", adminText("taskSets.form.noResearch")), ("processor", adminText("taskSets.form.configuredSearch"))
      ]) { next in change { $0.search = next } },
      .select("parallel", adminText("taskSets.form.parallel"), String(draft.parallel),
        (1...32).map { (String($0), String($0)) }) { next in change { $0.parallel = Int(next) ?? 1 } },
      .notice("parallel-help", adminText("taskSets.form.parallelHelp")),
      .select("attempts", adminText("taskSets.form.maxAttempts"), String(draft.attempts),
        (1...10).map { (String($0), String($0)) }) { next in change { $0.attempts = Int(next) ?? 3 } },
      .notice("attempts-help", adminText("taskSets.form.maxAttemptsHelp"))
    ]
  }

  private var sourceItems: [AutoItem] {
    var items: [AutoItem] = [
      .heading("source", adminText("taskSets.form.input"), detail: adminText("taskSets.source.intro"))
    ]
    if locked { items.append(.notice("locked", adminText("taskSets.form.sourceLocked"))) }
    items += files.items(
      session, label: adminText("taskSets.source.inputFile"), selected: sourcePage, space: sourceSpace,
      disabled: locked
    ) { _, page in
      guard let page, let source = AutoBatchDraft.source(from: page) else { return }
      change { $0.source = source }
    }
    if draft.source != .null {
      items += selectionItems
    } else if !locked {
      items.append(.row("upload", adminText("taskSets.source.upload")) { session.open("/knowledge-base") })
    }
    return items + error("source")
  }

  private var selectionItems: [AutoItem] {
    let format = draft.source["format"].text
    let title = page.data?.id == sourcePage ? page.data?["title"].text : nil
    var items: [AutoItem] = [
      .row("open-source", title ?? adminText("taskSets.source.openInput")) {
        session.open(Auto.document(sourcePage))
      }
    ]
    if locked {
      items.append(.row("format", adminText("taskSets.source.format"), detail: format.uppercased()))
    } else {
      items.append(.button("manual", adminText("taskSets.source.manual")) { change { $0.source = .null } })
      items.append(.select("format", adminText("taskSets.source.format"), format,
        AutoBatchDraft.formats.map { ($0, $0.uppercased()) }) { next in
        change { $0.source = Auto.setting($0.source, "format", .string(next)) }
      })
    }
    let field = { (key: String, label: String, detail: String?) in
      text("source-" + key, label, draft.selection(key), detail: detail, required: key == "table", disabled: locked) {
        $0.select(key, $1)
      }
    }
    if format == "xlsx" {
      items.append(field("sheet", adminText("taskSets.source.worksheet"), adminText("taskSets.source.worksheetHelp")))
    }
    if format == "sqlite" { items.append(field("table", adminText("taskSets.source.table"), nil)) }
    if format == "json" {
      items.append(field(
        "recordPath", adminText("taskSets.source.recordPath"), adminText("taskSets.source.recordPathHelp")))
    }
    if ["csv", "tsv", "xlsx"].contains(format) {
      items.append(field("headerRow", adminText("taskSets.source.headerRow"), adminText("taskSets.source.headerHelp")))
    }
    items.append(field("firstRow", adminText("taskSets.source.firstRow"), adminText("taskSets.source.firstHelp")))
    items.append(field("lastRow", adminText("taskSets.source.lastRow"), adminText("taskSets.source.lastHelp")))
    items.append(field("keyField", adminText("taskSets.source.keyField"), adminText("taskSets.source.keyHelp")))
    items.append(text("mapping", adminText("taskSets.source.inputFields"), draft.sourceFields, area: true,
      detail: adminText("taskSets.source.fieldsHelp"), disabled: locked) { $0.sourceFields = $1 })
    return items
  }

  private var outputItems: [AutoItem] {
    let output = draft.output
    var items: [AutoItem] = [.select("output", adminText("taskSets.output.saveAs"), draft.kind, [
      ("journal", adminText("taskSets.output.journal")), ("documents", adminText("taskSets.output.documents")),
      ("spreadsheet", adminText("taskSets.output.spreadsheet"))
    ]) { next in
      change { draft in
        var fields: [String: ChatValue] = ["kind": .string(next)]
        if next != "journal" { fields["spaceId"] = .string("") }
        if next == "documents" { fields["format"] = .string("text") }
        if next == "spreadsheet" { fields["fields"] = .object([:]) }
        draft.output = .object(fields)
      }
    }]
    if draft.kind != "journal" {
      items += folders.items(
        session, label: adminText("taskSets.output.folder"), selected: output["parentId"].text, space: outputSpace
      ) { space, page in
        change {
          let placed = Auto.setting($0.output, "spaceId", .string(space))
          $0.output = Auto.setting(placed, "parentId", page.map { ChatValue.string($0.id) })
        }
      }
    }
    if draft.kind == "documents" {
      items.append(.select("output-format", adminText("taskSets.output.format"), output["format"].text, [
        ("text", adminText("taskSets.output.text")), ("jsonl", adminText("taskSets.output.jsonl"))
      ]) { next in change { $0.output = Auto.setting($0.output, "format", .string(next)) } })
    }
    if draft.kind == "spreadsheet" {
      let appends = output["appendToSource"].yes
      let excel = draft.source["format"].text == "xlsx" && !draft.selection("sheet").isEmpty
        && !draft.selection("headerRow").isEmpty
      items.append(.toggle("append", adminText("taskSets.output.originalColumns"), appends,
        detail: adminText("taskSets.output.originalHelp"), run: appends || excel ? {
          change { $0.output = Auto.setting($0.output, "appendToSource", .flag(!appends)) }
        } : nil))
      items.append(text("columns", adminText("taskSets.output.resultColumns"), draft.resultColumns, area: true,
        detail: adminText("taskSets.output.columnsHelp")) { $0.resultColumns = $1 })
    }
    return items + error("output")
  }

  private var receiverItems: [AutoItem] {
    let receiver = draft.receiver
    var items: [AutoItem] = [.heading(
      "receiver", adminText("taskSets.form.receiverOptional"), detail: adminText("taskSets.form.receiverHelp"))]
    if let pending = agents.state(session, adminText("taskSets.form.agentsError"), prefix: "agents-") {
      items += pending
    } else {
      items.append(.select("agent", adminText("taskSets.form.receiverAgent"), receiver["agentId"].text,
        [("", adminText("taskSets.form.noReceiver"))] + (agents.data?.items ?? []).map {
          ($0.id, $0["name"].text + " · " + String($0.id.prefix(8)))
        }) { next in
        // A conversation the newly chosen agent is not in is dropped with the old agent.
        let kept = conversations(next).contains { $0.id == receiver["channelId"].text }
        change { draft in
          draft.receiver = next.isEmpty ? .null : .object([
            "agentId": .string(next), "channelId": .string(kept ? receiver["channelId"].text : ""),
            "instructions": .string(receiver["instructions"].text)
          ])
        }
      })
    }
    guard receiver != .null else { return items + error("receiver") }
    if let pending = channels.state(session, adminText("taskSets.form.conversationsError"), prefix: "channels-") {
      items += pending
    } else {
      let offered = conversations(receiver["agentId"].text)
      let chosen = offered.contains { $0.id == receiver["channelId"].text } ? receiver["channelId"].text : ""
      items.append(.select("channel", adminText("taskSets.form.receiverConversation"), chosen,
        [("", adminText("taskSets.form.chooseConversation"))]
          + offered.map { ($0.id, $0["label"].text) }) { next in
        change { $0.receive("channelId", next) }
      })
      if offered.isEmpty {
        items.append(.notice("channel-none", adminText("taskSets.form.noEligibleConversation")))
      }
    }
    items.append(text("receiver-notes", adminText("taskSets.form.receiverInstructions"),
      receiver["instructions"].text, area: true, required: true) { $0.receive("instructions", $1) })
    return items + error("receiver")
  }
}
