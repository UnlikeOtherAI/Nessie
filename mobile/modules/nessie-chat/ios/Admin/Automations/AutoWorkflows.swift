import SwiftUI

/// Which part of Workflows is open: a workflow, one of its installations, a run, or the failed runs.
struct AutoWorkflowPlace: Equatable {
  var template = ""
  var installation = ""
  var run = ""
  var failed = false

  init() {}

  init(query: [String: String]) {
    template = query["template"] ?? ""
    installation = query["installation"] ?? ""
    run = query["run"] ?? ""
    failed = query["failedRuns"] == "1"
  }
}

enum AutoWorkflowWords {
  private static let serviceReason =
    "This workflow runs as a service. A person must start the workflow to run this agent step."

  static func reason(_ text: String) -> String {
    text == serviceReason ? adminText("workflows.serviceAgentStepReason") : text
  }

  static func when(_ raw: String) -> String { raw.isEmpty ? "—" : Auto.relative(raw) }

  static func short(_ id: String) -> String { String(id.prefix(8)) }

  static func step(_ type: String) -> String {
    type == "agent" ? adminText("workflows.agent")
      : Auto.word(Auto.adminKey("workflows.stepType." + type), or: type)
  }

  static func installation(_ status: String) -> String {
    Auto.word(Auto.adminKey("workflows.installationStatus." + status), or: status)
  }

  static func run(_ status: String) -> String {
    Auto.word(Auto.adminKey("workflows.runStatus." + status), or: status)
  }

  static func stepStatus(_ status: String) -> String {
    Auto.word(Auto.adminKey("workflows.stepStatus." + status), or: status)
  }

  static func duration(_ start: String, _ end: String) -> String? {
    guard let from = chatDate(start), let until = chatDate(end) else { return nil }
    let seconds = until.timeIntervalSince(from)
    guard seconds >= 0 else { return nil }
    if seconds < 1 {
      return adminText("workflows.duration.milliseconds", ["count": String(Int(seconds * 1000))])
    }
    if seconds < 60 {
      let tenths = ((seconds * 10).rounded() / 10).formatted(.number.locale(chatLocale()))
      return adminText("workflows.duration.seconds", ["count": tenths])
    }
    return adminText("workflows.duration.minutes", ["count": String(Int((seconds / 60).rounded()))])
  }

  /// What a row says about a workflow's installations, from the server's own count.
  static func installed(_ summary: ChatValue) -> String? {
    guard case .number = summary["total"] else { return nil }
    let (total, active) = (summary["total"].count, summary["active"].count)
    if total == 0 { return adminText("workflows.draft") }
    if active == 0 { return Auto.adminCount("workflows.inactive", total) }
    if active == total { return adminText("workflows.active") }
    return adminText("workflows.activeOf", ["active": String(active), "total": String(total)])
  }
}

/// The Workflows tab: the workflows, and what one leads to (`Workflows.tsx`).
struct AutoWorkflows: View {
  let session: AdminSession
  let tabs: AutoItem
  @State private var place: AutoWorkflowPlace

  init(session: AdminSession, tabs: AutoItem) {
    self.session = session
    self.tabs = tabs
    _place = State(initialValue: AutoWorkflowPlace(query: session.query))
  }

  var body: some View {
    Group {
      if !place.run.isEmpty {
        AutoWorkflowRun(session: session, id: place.run, head: head { place.run = "" })
          .id(place.run)
      } else if !place.installation.isEmpty {
        AutoInstallation(session: session, id: place.installation, head: head { place.installation = "" }) {
          place.run = $0
        }
        .id(place.installation)
      } else if !place.template.isEmpty, session.viewer.isOwnerOrAdmin {
        AutoWorkflowTemplate(
          session: session, id: place.template, head: head { place.template = "" },
          installation: { place.installation = $0 }, deleted: { place = AutoWorkflowPlace() }
        )
        .id(place.template)
      } else if place.failed {
        AutoFailedRuns(session: session, head: head { place.failed = false }) { place.run = $0 }
      } else {
        AutoWorkflowCatalogue(session: session, tabs: tabs, place: $place)
      }
    }
    .onChange(of: session.query) { _, query in place = AutoWorkflowPlace(query: query) }
  }

  private func head(_ back: @escaping () -> Void) -> [AutoItem] {
    [tabs, .button("return", adminText("common.back"), run: back)]
  }
}

private struct AutoWorkflowCatalogue: View {
  let session: AdminSession
  let tabs: AutoItem
  @Binding var place: AutoWorkflowPlace
  @State private var search: String
  @State private var importing = false
  @State private var sending = false
  @StateObject private var list = AutoPages()
  @StateObject private var failures = AutoQuery()

  init(session: AdminSession, tabs: AutoItem, place: Binding<AutoWorkflowPlace>) {
    self.session = session
    self.tabs = tabs
    _place = place
    _search = State(initialValue: session.query["tab"] == "workflows" ? session.query["search"] ?? "" : "")
  }

  private var admin: Bool { session.viewer.isOwnerOrAdmin }
  private var path: String { list.path("/api/v1/workflows") }
  private let failuresPath = "/api/v1/workflows/workflow-runs?status=failed&countOnly=true"

  var body: some View {
    AutoScreen(
      session: session, title: adminText("triggers.automations.title"), items: items, sheet: sheet,
      refresh: { await load() }
    )
    .task(id: path) { await load() }
  }

  private func load() async {
    if admin { await list.load(session, path) }
    await failures.load(session, failuresPath, envelope: true)
  }

  private var failed: String {
    if failures.failure != nil { return adminText("workflows.failedRunsError") }
    let answer = failures.data ?? .null
    let count = answer["meta"]["total"] == .null ? answer["data"].items.count : answer["meta"]["total"].count
    return Auto.adminCount("workflows.failedCount", count)
  }

  private var items: [AutoItem] {
    var items: [AutoItem] = [
      tabs, .row("failed", adminText("workflows.failedToggle"), detail: failed) { place.failed = true }
    ]
    guard admin else { return items + [.empty("denied", adminText("common.adminAccessRequired"))] }
    items.append(.button("new-workflow", adminText("workflows.newWorkflow"), primary: true) {
      session.open("/admin/automations/workflows/designer")
    })
    items.append(.button("import", adminText("workflows.import")) { importing = true })
    items.append(.field("workflow-search", adminText("workflows.searchWorkflows"), AutoField(
      value: search, limit: 512, change: { search = $0 })))
    if let pending = list.state(session, adminText("workflows.loadWorkflowsError")) { return items + pending }
    let asked = search.trimmingCharacters(in: .whitespaces)
    let sorted = list.rows.sorted { $0["name"].text.localizedStandardCompare($1["name"].text) == .orderedAscending }
    let shown = asked.isEmpty ? sorted : sorted.filter {
      $0["name"].text.localizedCaseInsensitiveContains(asked)
        || $0["description"].text.localizedCaseInsensitiveContains(asked)
    }
    if shown.isEmpty {
      items.append(.empty("empty", sorted.isEmpty ? adminText("workflows.noWorkflows")
        : adminText("workflows.noSearchResults")))
    }
    items += shown.map(row)
    return items + list.pager()
  }

  private func row(_ template: ChatValue) -> AutoItem {
    let count = template["installationSummary"]["total"].count
    let detail = Auto.joined([
      "v" + String(template["version"].count),
      Auto.adminCount("workflows.stepCount", template["graph"]["steps"].items.count),
      count > 0 ? Auto.adminCount("workflows.installationCount", count) : nil,
      AutoWorkflowWords.when(template["updatedAt"].text)
    ])
    return .row(
      template.id, template["name"].text, detail: detail,
      meta: AutoWorkflowWords.installed(template["installationSummary"])) { place.template = template.id }
  }

  private var sheet: AutoSheet? {
    guard importing else { return nil }
    let close = { if !sending { importing = false } }
    return AutoSheet(adminText("workflows.importWorkflow"), locked: sending, close: close, content: {
      AutoWorkflowImport(session: session, busy: $sending, close: close) { template in
        importing = false
        place.template = template
      }
    })
  }
}

private struct AutoFailedRuns: View {
  let session: AdminSession
  let head: [AutoItem]
  let open: (String) -> Void
  @StateObject private var list = AutoPages()

  private var path: String { list.path("/api/v1/workflows/workflow-runs", [("status", "failed")]) }

  var body: some View {
    AutoScreen(
      session: session, title: adminText("triggers.automations.title"), items: items,
      refresh: { await list.load(session, path) }
    )
    .task(id: path) { await list.load(session, path) }
  }

  private var items: [AutoItem] {
    let head = head + [.heading("failures", adminText("workflows.failedRuns"))]
    if let pending = list.state(session, adminText("workflows.failedRunsError")) { return head + pending }
    if list.rows.isEmpty { return head + [.empty("empty", adminText("workflows.noFailedRuns"))] }
    let rows: [AutoItem] = list.rows.map { run in
      let said = Auto.filled(run["errorMessage"].text) ?? run["summary"].text
      return .row(
        run.id, adminText("workflows.runTitle", ["id": AutoWorkflowWords.short(run.id)]),
        detail: Auto.filled(AutoWorkflowWords.reason(said)) ?? adminText("workflows.failedRuns"),
        meta: AutoWorkflowWords.when(Auto.filled(run["finishedAt"].text) ?? run["updatedAt"].text)
      ) { open(run.id) }
    }
    return head + rows + list.pager()
  }
}
