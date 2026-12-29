import NessieUI
import SwiftUI

/// Everything a computer's page reads before it draws a tab.
struct AdminComputerData {
  let record: ChatValue
  let access: ChatValue
  let sharing: ChatValue?
  let sync: ChatValue?
  let running: Int
  let hosts: [ChatValue]

  var id: String { record.id }
  var name: String { record["label"].text }
  var canManage: Bool { access["canManage"].yes }
  var privateScope: Bool { record["scope"]["kind"].text == "private" }

  var syncVisible: Bool {
    guard let sync else { return false }
    let status = sync["status"].text
    return status != "not_private" && (canManage || status != "not_requested")
  }

  var latestActive: ChatValue? {
    access["descriptorRevisions"].items
      .filter { $0["reviewStatus"].text == "active" }
      .max { $0["revision"].count < $1["revision"].count }
  }

  var presence: String {
    switch record["status"].text {
    case "online", "draining": return "online"
    case "paused": return "paused"
    default: return "offline"
    }
  }

  var condition: String? {
    switch record["status"].text {
    case "draining": return "finishing"
    case "error": return "error"
    case "pending_pairing": return "unfinished"
    case "revoked": return "disconnected"
    default: return nil
    }
  }

  var statusLabel: String {
    guard let condition else { return AdminComputerWords.presenceLabel(presence) }
    return adminText("computerPage.condition.\(condition).label")
  }

  var statusTitle: String {
    guard let condition else { return AdminComputerWords.presenceTitle(presence) }
    return adminText("computerPage.condition.\(condition).title")
  }
}

private struct AdminComputerPrepared {
  var changeID = ""
  var token = ""
}

/// One computer: its state, what may be done to it and its tabs.
struct AdminComputerDetail: View {
  let session: AdminSession
  let computerID: String
  @StateObject private var actions = AdminComputerActions()
  @State private var data: AdminComputerData?
  @State private var failure = ""
  @State private var tab: String
  @State private var prepared = AdminComputerPrepared()
  @State private var executionSheet: Bool
  @State private var retainedSheet: Bool
  @Environment(\.scenePhase) private var phase

  init(session: AdminSession, computerID: String) {
    self.session = session
    self.computerID = computerID
    let query = session.query
    _tab = State(initialValue: query["tab"] ?? "overview")
    _executionSheet = State(initialValue: query["executionKeys"] == "1" || query["executionEnrollment"] != nil)
    _retainedSheet = State(
      initialValue: query["retainedImport"] == "1" || query["retainedEnrollment"] != nil
        || query["retainedGrant"] != nil)
  }

  private var title: String { data?.name ?? adminText("computerPage.fallbackTitle") }

  var body: some View {
    ZStack {
      if let data, tab == "sessions" {
        AdminComputerSessionsTab(
          session: session, data: data, actions: actions, title: title,
          header: { header(data) },
          execution: { executionSheet = true }, retained: { retainedSheet = true })
      } else {
        screen
      }
    }
    .task(id: "\(actions.revision):\(phase == .active)") { await watch() }
    .nessieSheet(
      adminText("executors.change.unknown.title"),
      isPresented: Binding(get: { !prepared.changeID.isEmpty }, set: { if !$0 { prepared = .init() } }),
      size: .large
    ) {
      AdminComputerChangeReview(session: session, changeID: prepared.changeID, token: prepared.token) { change in
        prepared = .init()
        actions.refresh()
        if change["action"].text == "remove" { session.open("/admin/computers") }
      }
    }
    .nessieSheet(adminText("executors.executionIssuer.doorway"), isPresented: $executionSheet, size: .large) {
      AdminComputerExecutionKeys(
        session: session, computerID: computerID,
        enrollmentID: session.query["executionEnrollment"] ?? "")
    }
    .nessieSheet(adminText("executors.retainedImport.title"), isPresented: $retainedSheet, size: .large) {
      AdminComputerRetainedImport(
        session: session, computerID: computerID,
        enrollmentID: session.query["retainedEnrollment"] ?? "",
        grantID: session.query["retainedGrant"] ?? "")
    }
  }

  private var screen: some View {
    let model = actions
    return AdminScreen(title: title, path: session.route.path, onRefresh: { await model.refresh() }) {
      if !failure.isEmpty {
        NessieErrorState(failure, layout: .inline) { actions.refresh() }
      }
      if let data {
        header(data)
        if data.canManage, !session.viewer.teamID.isEmpty, data.sharing == nil,
           tab == "people" || tab == "overview" {
          NessieErrorState(adminText("computerPage.sharingLoadFailed"), layout: .inline) { actions.refresh() }
        }
        content(data)
      } else if failure.isEmpty {
        NessieSpinner(adminText("computerPage.loading"))
      }
    }
  }

  @ViewBuilder private func header(_ data: AdminComputerData) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      HStack(alignment: .top, spacing: 0) {
        NessiePageHeader(data.name, subtitle: detail(data))
        if data.canManage {
          NessieMoreButton(items: lifecycle(data))
            .accessibilityLabel(adminText("computerPage.lifecycle.menu"))
            .nessiePageMargin()
        }
      }
      if data.record["ownerConfirmationNeeded"].yes {
        NessieNotice(adminText("computerPage.ownerConfirmation.body"), tone: .warning).nessiePageMargin()
        AdminComputerButton(
          title: adminText("computerPage.ownerConfirmation.action"), busy: actions.busy == "confirm"
        ) { confirmOwnership() }
      }
      if let error = actions.error { NessieNotice(error, tone: .danger).nessiePageMargin() }
      NessieTabStrip(selection: $tab, tabs: tabs(data))
    }
  }

  private func detail(_ data: AdminComputerData) -> String {
    var parts = [
      AdminComputerWords.os(data.record["platformFacts"]["platform"]["os"].text), data.statusLabel
    ]
    if data.presence != "online" {
      let ago = AdminComputerWords.ago(data.record["lastSeenAt"].text)
      parts.append(adminText("computerPage.status.lastSeen", ["ago": ago]))
    }
    return parts.joined(separator: " · ")
  }

  private func tabs(_ data: AdminComputerData) -> [NessieTab<String>] {
    var tabs = [
      NessieTab("overview", adminText("computerPage.tabs.overview")),
      NessieTab("agents", adminText("computerPage.tabs.agents")),
      NessieTab("people", adminText("computerPage.tabs.people")),
      NessieTab("sessions", adminText("computerPage.tabs.sessions")),
      NessieTab("activity", adminText("computerPage.tabs.activity"))
    ]
    if data.syncVisible { tabs.append(NessieTab("sync", adminText("computerPage.tabs.sync"))) }
    return tabs
  }

  @ViewBuilder private func content(_ data: AdminComputerData) -> some View {
    switch tab {
    case "agents": AdminComputerAgents(session: session, data: data, actions: actions)
    case "people": AdminComputerPeople(session: session, data: data, actions: actions)
    case "activity": AdminComputerActivity(session: session, data: data, actions: actions)
    case "sync" where data.syncVisible: AdminComputerSync(session: session, data: data, actions: actions)
    default: AdminComputerOverview(session: session, data: data, actions: actions) { tab = $0 }
    }
  }

  private func lifecycle(_ data: AdminComputerData) -> [NessieMenuItem] {
    let status = data.record["status"].text
    var choices: [String] = []
    if status == "paused" { choices.append("resume") }
    if ["online", "offline", "error"].contains(status) { choices.append("pause") }
    if status != "revoked" && status != "pending_pairing" { choices.append("revoke") }
    choices.append("remove")
    return choices.map { action in
      NessieMenuItem(
        id: action, adminText("computerPage.lifecycle.\(action)"),
        destructive: action == "remove" || action == "revoke"
      ) { prepare(action) }
    }
  }

  private func prepare(_ action: String) {
    actions.run(action, session, failure: adminText("computerPage.errors.lifecycle")) {
      let reply = try await session.post("/api/v1/executors/executor-access-changes", [
        "executorId": computerID, "change": ["kind": "lifecycle", "action": action]
      ])
      prepared = AdminComputerPrepared(
        changeID: reply["accessChangeId"].text, token: reply["confirmationToken"].text)
    }
  }

  private func confirmOwnership() {
    actions.run("confirm", session, failure: adminText("computerPage.ownerConfirmation.failed")) {
      try await session.post(adminComputerPath(computerID, "/owner-confirmation"))
    }
  }

  private func watch() async {
    guard phase == .active else { return }
    while !Task.isCancelled {
      await read()
      do { try await Task.sleep(for: .seconds(20)) } catch { return }
    }
  }

  @MainActor private func read() async {
    do {
      let record = try await session.get(adminComputerPath(computerID))
      let access = try await session.get(adminComputerPath(computerID, "/access"))
      var sharing: ChatValue?
      if access["canManage"].yes && !session.viewer.teamID.isEmpty {
        sharing = try? await AdminComputerSharing.read(session, computerID)
      }
      var sync: ChatValue?
      if record["scope"]["kind"].text == "private" {
        sync = try? await session.get(adminComputerPath(computerID, "/folder-sync"))
      }
      let reported = try? await session.get(
        "/api/v1/executors/executor-sessions?executorId=" + adminQuery(computerID))
      let open: Set<String> = ["starting", "working", "waiting_for_input"]
      let running = (reported?.items ?? []).filter { open.contains($0["status"].text) }.count
      let inference = try? await session.get("/api/v1/inference/local/hosts")
      let hosts = (inference?["hosts"].items ?? []).filter { $0["executorId"].text == computerID }
      try Task.checkCancellation()
      data = AdminComputerData(
        record: record, access: access, sharing: sharing, sync: sync, running: running, hosts: hosts)
      failure = ""
    } catch is CancellationError {
      return
    } catch let error {
      if Task.isCancelled { return }
      // Neither a failed record read nor a failed access check confirms old management controls.
      data = nil
      let status = (error as? ChatFailure)?.status ?? 0
      if status == 404 || status == 403 {
        failure = adminText("computerPage.missing")
      } else {
        failure = adminText("computerPage.loadFailed")
      }
    }
  }
}
