import SwiftUI

enum AutoBatchWords {
  static func progress(_ job: ChatValue) -> String {
    let number = { (value: Int) in value.formatted(.number.locale(chatLocale())) }
    return adminText("taskSets.progress", [
      "completed": number(job["completedItems"].count), "total": number(job["totalItems"].count)
    ])
  }

  static func reason(_ code: String) -> String {
    Auto.word(
      Auto.adminKey("taskSets.reasons." + code.lowercased()), or: adminText("taskSets.reasons.unknown"))
  }
}

/// The Batch jobs tab of Automations.
struct AutoBatchList: View {
  let session: AdminSession
  let tabs: AutoItem
  @StateObject private var list = AutoPages()

  private var path: String { list.path("/api/v1/tasks/task-sets") }

  var body: some View {
    AutoScreen(
      session: session, title: adminText("triggers.automations.title"), items: items,
      refresh: { await list.load(session, path) }
    )
    .task(id: path) { await list.load(session, path) }
  }

  private var items: [AutoItem] {
    let head: [AutoItem] = [
      tabs, .notice("batch-info", adminText("taskSets.list.subtitle")),
      .button("create", adminText("taskSets.list.new"), primary: true) {
        session.open("/admin/automations/batch-jobs/new")
      }
    ]
    if let pending = list.state(session, adminText("taskSets.list.loadError")) { return head + pending }
    if list.rows.isEmpty { return head + [.empty("empty", adminText("taskSets.list.empty"))] + list.pager() }
    let rows: [AutoItem] = list.rows.map { job in
      .row(
        job.id, job["name"].text,
        detail: Auto.joined([
          job["processor"]["model"].text, AutoBatchWords.progress(job), Auto.stamp(job["statusChangedAt"].text)
        ]),
        meta: adminText("taskSets.statuses." + job["status"].text)
      ) { session.open(Auto.batch(job.id)) }
    }
    return head + rows + list.pager()
  }
}

/// One batch job: where it stands, its items, and its settings while it may be edited (`Batch.tsx`).
struct AutoBatch: View {
  let session: AdminSession
  let id: String
  @StateObject private var query = AutoQuery()
  @StateObject private var rows = AutoPages()
  @StateObject private var processors = AutoQuery()
  @StateObject private var models = AutoLocalModels()
  @StateObject private var work = AutoWork()
  @StateObject private var itemSubmission = AutoWork()
  @StateObject private var form = AutoSaver()
  @StateObject private var items = AutoSaver()
  @State private var selected: String?
  @State private var adding = false
  @State private var editing = false

  init(session: AdminSession, id: String) {
    self.session = session
    self.id = id
    _selected = State(initialValue: Auto.filled(session.query["item"]))
  }

  private var path: String { "/api/v1/tasks/task-sets/" + Auto.segment(id) }
  private var job: ChatValue? { query.data?.id == id ? query.data : nil }
  private var status: String { job?["status"].text ?? "" }
  private var current: String { job?["currentItemId"].text ?? "" }
  private var editable: Bool {
    ["draft", "ready", "paused", "blocked"].contains(status) && current.isEmpty
  }
  /// A finished job whose delivery is blocked keeps one field open: its receiver.
  private var receiverOnly: Bool { status == "completed" && job?["deliveryStatus"].text == "blocked" }
  /// Work that moves by itself is read again until it stands still.
  private var moving: Bool {
    ["running", "waiting", "importing"].contains(status) || !current.isEmpty
      || job?["deliveryStatus"].text == "pending"
  }
  private var hostID: String {
    let binding = job?["processor"]["localInferenceBindingId"].text ?? ""
    guard !binding.isEmpty else { return "" }
    return processors.data?.items.first { $0["localInferenceBindingId"].text == binding }?["localInferenceHostId"]
      .text ?? ""
  }
  /// Item pages are read again when the job moved.
  private var progress: String {
    [rows.path(path + "/items"), String(job?["completedItems"].count ?? -1), current,
      job?["statusChangedAt"].text ?? ""].joined(separator: "|")
  }

  var body: some View {
    AutoScreen(
      session: session, title: job?["name"].text ?? adminText("taskSets.detail.fallbackTitle"), items: lines,
      sheet: sheet, refresh: { await refresh() }
    )
    .task(id: moving) {
      await query.load(session, path)
      while moving, !Task.isCancelled {
        try? await Task.sleep(for: .seconds(5))
        if !Task.isCancelled { await query.load(session, path) }
      }
    }
    .task(id: progress) {
      if job != nil { await rows.load(session, rows.path(path + "/items")) }
    }
    .task { await processors.load(session, "/api/v1/tasks/task-sets/processors") }
    .task(id: hostID) {
      while !hostID.isEmpty, !Task.isCancelled {
        await models.load(session)
        try? await Task.sleep(for: .seconds(30))
      }
    }
  }

  private func refresh() async {
    await query.load(session, path)
    await rows.load(session, rows.path(path + "/items"))
    if !hostID.isEmpty { await models.load(session) }
  }

  private func act(_ action: String) {
    work.run(action, session, fallback: adminText("taskSets.detail.taskSetUpdateError")) {
      query.replace(try await session.post(path + "/actions", ["action": action]))
    }
  }

  // MARK: Lines

  private var lines: [AutoItem] {
    let failed = adminText("taskSets.detail.loadError")
    if let pending = query.state(session, failed) { return pending }
    guard let job else { return [.empty("missing", failed)] }
    var lines: [AutoItem] = [.row(
      "progress", AutoBatchWords.progress(job),
      detail: Auto.joined([
        job["objective"].text,
        status == "paused" && !current.isEmpty ? adminText("taskSets.detail.waitingStop") : nil,
        adminText("taskSets.detail.updated", ["date": Auto.stamp(job["statusChangedAt"].text)]),
        job["skippedItems"].count > 0
          ? adminText("taskSets.detail.skipped", ["count": String(job["skippedItems"].count)]) : nil
      ], "\n"),
      meta: adminText("taskSets.statuses." + status))]
    if let reason = Auto.filled(job["reason"].text) {
      lines.append(.notice("reason", AutoBatchWords.reason(reason), .warning))
    }
    if let error = work.error { lines.append(.notice("action-error", error, .danger)) }
    lines += actions(job)
    lines += links(job)
    lines.append(.row(
      "processor", adminText("taskSets.detail.processor", ["model": job["processor"]["model"].text]),
      detail: adminText("taskSets.detail.order")))
    if editable {
      lines.append(.row("edit", adminText("taskSets.detail.edit")) { editing = true })
    } else {
      if receiverOnly {
        lines.append(.row("receiver-edit", adminText("taskSets.detail.changeReceiver")) { editing = true })
      }
      lines.append(.row("configuration", adminText("taskSets.detail.configuration"), detail:
        Auto.filled(job["instructions"].text) ?? adminText("taskSets.detail.noInstructions")))
    }
    lines += itemLines
    if !hostID.isEmpty { lines += models.items(session, hostID: hostID) }
    return lines
  }

  private func actions(_ job: ChatValue) -> [AutoItem] {
    var lines: [AutoItem] = []
    let button = { (action: String, label: String, primary: Bool) in
      lines.append(.button(
        action, label, primary: primary, danger: action == "cancel", disabled: work.busy) { act(action) })
    }
    if status == "draft" || status == "ready" { button("start", adminText("taskSets.detail.start"), true) }
    if status == "paused" || status == "blocked" {
      // The server refuses Resume until the item that is stopping has let go.
      lines.append(.button(
        "resume", adminText("taskSets.detail.resume"), primary: true, disabled: work.busy || !current.isEmpty
      ) { act("resume") })
    }
    if status == "completed", job["deliveryStatus"].text == "blocked" {
      button("retry", adminText("taskSets.detail.retryDelivery"), true)
    }
    if status == "draft", job["source"] == .null {
      lines.append(.button("add-item", adminText("taskSets.detail.addItem")) {
        itemSubmission.error = nil
        adding = true
      })
    }
    if ["running", "waiting", "importing"].contains(status) {
      button("pause", adminText("taskSets.detail.pause"), false)
    }
    if status != "completed", status != "cancelled" {
      button("cancel", adminText("taskSets.detail.cancel"), false)
    }
    return lines
  }

  private func links(_ job: ChatValue) -> [AutoItem] {
    var lines: [AutoItem] = []
    if !current.isEmpty {
      lines.append(.button("current", adminText("taskSets.detail.openCurrent")) { selected = current })
    }
    if let page = Auto.filled(job["source"]["pageId"].text) {
      lines.append(.row("input", adminText("taskSets.detail.openInput")) { session.open(Auto.document(page)) })
    }
    if let page = Auto.filled(job["outputPageId"].text) {
      lines.append(.row("output", adminText("taskSets.detail.openOutput")) { session.open(Auto.document(page)) })
    }
    if let channel = Auto.filled(job["receiver"]["channelId"].text) {
      lines.append(.row("receiver", adminText("taskSets.detail.openReceiver")) {
        session.open("/channels/" + Auto.segment(channel))
      })
      let sent = adminText("taskSets.detail.deliveryStatuses." + job["deliveryStatus"].text)
      lines.append(.notice("delivery", adminText("taskSets.detail.receiverDelivery", ["status": sent])))
    }
    return lines
  }

  private var itemLines: [AutoItem] {
    let head: [AutoItem] = [.heading("items", adminText("taskSets.detail.items"))]
    if let pending = rows.state(session, adminText("taskSets.detail.itemsError"), prefix: "items-") {
      return head + pending
    }
    if rows.rows.isEmpty { return head + [.empty("empty", adminText("taskSets.detail.emptyItems"))] }
    let lines: [AutoItem] = rows.rows.map { item in
      let title = Auto.filled(item["prompt"].text) ?? Auto.filled(item["sourceLocator"].text)
        ?? adminText("taskSets.detail.sourceRecord")
      return .row(
        "item-" + item.id, String(item["sequence"].count) + " · " + title,
        detail: Auto.joined([item["sourceLocator"].text, Auto.stamp(item["statusChangedAt"].text)]),
        meta: adminText("taskSets.statuses." + item["status"].text)
      ) { selected = item.id }
    }
    return head + lines + rows.pager()
  }

  // MARK: Sheets

  private var sheet: AutoSheet? {
    let changed = { () -> Void in Task { await refresh() } }
    if let selected {
      return AutoSheet(adminText("taskSets.detail.itemDialog"), close: {
        items.flush()
        self.selected = nil
      }, content: {
        AutoBatchItem(
          session: session, jobID: id, itemID: selected, editable: editable, saver: items,
          select: { self.selected = $0 }, changed: changed, close: { self.selected = nil }
        )
        .id(selected)
      })
    }
    if adding, status == "draft", job?["source"] == .null {
      return AutoSheet(adminText("taskSets.detail.addItemDialog"), locked: itemSubmission.busy, close: {
        if !itemSubmission.busy { adding = false }
      }, content: {
        AutoBatchItemEditor(
          session: session, jobID: id, item: nil, saver: items, work: itemSubmission,
          changed: changed, close: { adding = false })
      })
    }
    if editing, editable || receiverOnly, let job {
      let close = {
        form.flush()
        editing = false
      }
      let title = receiverOnly ? adminText("taskSets.detail.changeReceiver") : adminText("taskSets.detail.edit")
      return AutoSheet(title, close: close, content: {
        AutoBatchForm(session: session, job: job, saver: form, saved: { query.replace($0) }, close: close)
      })
    }
    return hostID.isEmpty ? nil : models.sheet(session, hostID: hostID)
  }
}

/// The form of a batch job that does not exist yet.
struct AutoNewBatch: View {
  let session: AdminSession
  @StateObject private var saver = AutoSaver()

  var body: some View {
    AutoBatchForm(
      session: session, job: nil, saver: saver, saved: { session.open(Auto.batch($0.id)) }, close: {})
  }
}
