import NessieUI
import SwiftUI

/// Agents with access: per connected account where there is one, else the app's capabilities per agent.
struct AppAgentsTab: View {
  let session: AdminSession
  let app: ChatValue
  let deepCRM: Bool
  @State private var chosen = ""

  private var connections: [ChatValue] { app["connections"].items }

  var body: some View {
    if connections.isEmpty || deepCRM {
      AppDirectAccess(session: session, app: app, perTool: deepCRM)
    } else {
      let current = connections.first { $0.id == chosen } ?? connections[0]
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if connections.count > 1 {
          NessieFormField(adminText("apps.books.connection")) {
            NessieSelect(
              adminText("apps.books.connection"),
              selection: Binding(get: { current.id }, set: { chosen = $0 }),
              options: connections.map { NessieOption($0.id, $0["displayName"].text) })
          }
          .nessiePageMargin()
        } else {
          NessieSectionHeader(current["displayName"].text)
        }
        AccountAgentsBlock(session: session, accountID: "app:\(current.id)")
          .id(current.id)
      }
    }
  }
}

/// The app-wide switch: one agent's access is written as the same verdict on every grantable capability.
struct AppDirectAccess: View {
  let session: AdminSession
  let app: ChatValue
  /// The app's tools are chosen one by one on the agent's page (DeepCRM).
  let perTool: Bool

  @State private var tools: [ChatValue] = []
  @State private var targets: [ChatValue] = []
  @State private var loaded = false
  @State private var failure: String?
  @State private var turn = 0
  @State private var selected = ""
  @State private var showing = false
  @StateObject private var write = AppsWrite()

  private var canManage: Bool { session.viewer.isOwnerOrAdmin }
  private var connectionIDs: [String] { app["connections"].items.map(\.id) }
  private var projection: AppAccessProjection {
    AppAccessProjection(tools: tools, connectionIDs: connectionIDs)
  }
  private var managed: Bool {
    canManage && !connectionIDs.isEmpty && !projection.grantable.isEmpty
  }

  private var rows: [AppAccessRow] {
    let reaching = app["agentsWithAccess"].items
    guard managed else { return reaching.map { AppAccessRow(observed: $0) } }
    let reachable = Set(reaching.map { $0["agentId"].text })
    let current = projection
    return targets.map { AppAccessRow(target: $0, projection: current, reachable: reachable) }
  }

  private func agentPath(_ id: String, tools: Bool) -> String {
    let base = "/admin/agents/\(adminSegment(id))"
    return tools ? "\(base)?tab=access#agent-tool-deep-crm" : base
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      LoadStandIn()
      notice
      if let failure {
        NessieErrorState(failure, layout: .inline) { turn += 1 }
      } else if !loaded {
        NessieSpinner(adminText("apps.agentAccess.loading"))
      } else {
        list
      }
    }
    .task(id: turn) { await load() }
    .nessieSheet(rows.first { $0.id == selected }?.name ?? "", isPresented: $showing) {
      if showing, let row = rows.first(where: { $0.id == selected }) {
        grant(row)
      }
    }
  }

  private func load() async {
    failure = nil
    guard canManage else {
      loaded = true
      return
    }
    do {
      let nextTools = try await session.get("/api/v1/integrations/mcp/tools").items
      let nextTargets = try await session.get("/api/v1/integrations/mcp/tools/policy-targets").items
      if Task.isCancelled { return }
      tools = nextTools
      targets = nextTargets
      loaded = true
    } catch is CancellationError {
      return
    } catch {
      failure = session.errorMessage(error, fallback: adminText("apps.agentAccess.loadError"))
    }
  }

  private func review(_ connectionID: String) {
    session.open("/admin/advanced/tools?status=pending_review&instance=\(adminSegment(connectionID))")
  }

  @ViewBuilder private var notice: some View {
    let current = projection
    if loaded && canManage && !connectionIDs.isEmpty {
      if current.waiting > 0, let connection = current.waitingConnectionID {
        NessieNotice(
          current.grantable.isEmpty && current.open.isEmpty
            ? adminText("apps.agentAccess.waitingReview")
            : adminText("apps.agentAccess.waitingCount", ["count": String(current.waiting)]),
          tone: .warning
        )
        .nessiePageMargin()
        AppsAction(title: adminText("apps.agentAccess.reviewCapabilities")) { review(connection) }
      } else if current.grantable.isEmpty {
        NessieNotice(
          current.open.isEmpty
            ? adminText("apps.agentAccess.noCapabilities")
            : adminText("apps.agentAccess.openToAll", ["count": String(current.open.count)])
        )
        .nessiePageMargin()
      } else if !current.open.isEmpty {
        NessieNotice(
          adminText(
            "apps.agentAccess.openAndGrantable",
            ["open": String(current.open.count), "grantable": String(current.grantable.count)])
        )
        .nessiePageMargin()
      }
    }
  }

  private var headline: String {
    if !managed { return AppsText.adminPlural("apps.agentAccess.agentsCanUse", rows.count) }
    return adminText(
      "apps.agentAccess.agentsAllowed",
      ["allowed": String(rows.filter(\.allowed).count), "total": String(rows.count)])
  }

  private var consequence: String {
    if !managed { return adminText("apps.agentAccess.observedConsequence") }
    let timing = ["timing": adminText("apps.agentAccess.changeTiming")]
    return projection.open.isEmpty
      ? adminText("apps.agentAccess.deniedConsequence", timing)
      : adminText("apps.agentAccess.openConsequence", timing)
  }

  @ViewBuilder private var list: some View {
    let current = rows
    if current.isEmpty || (managed && !current.contains(where: \.allowed)) {
      NessieEmptyState(
        adminText("apps.detail.noAgents"),
        message: connectionIDs.isEmpty
          ? adminText("apps.detail.agentsNotConnected") : adminText("apps.detail.agentsConnected"),
        icon: .bot)
    }
    if !current.isEmpty {
      AppsProse(text: headline)
      NessieSection {
        ForEach(current) { row in
          NessieListRow(
            row.name,
            subtitle: AppsText.join([
              row.assistant ? adminText("apps.agentAccess.assistant") : nil,
              row.managed ? row.summary : row.role,
            ]),
            leading: .avatar(NessieAvatar(name: row.name, size: .md)), accessory: .chevron, subtitleLines: 3
          ) {
            if row.managed {
              selected = row.id
              showing = true
            } else {
              session.open(agentPath(row.id, tools: perTool))
            }
          }
        }
      }
    }
    AppsProse(text: consequence)
  }

  @ViewBuilder private func grant(_ row: AppAccessRow) -> some View {
    let name = ["agent": row.name, "app": app["displayName"].text]
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieListRow(row.name, subtitle: row.summary, accessory: .chevron) {
          showing = false
          session.open(agentPath(row.id, tools: false))
        }
        NessieSwitchRow(
          row.on
            ? adminText("apps.agentAccess.removeAccess", name) : adminText("apps.agentAccess.letUse", name),
          isOn: Binding(get: { row.on }, set: { set(row.id, enabled: $0) }), isBusy: write.busy
        )
        .disabled(write.busy)
      }
      if let failure = write.failure {
        NessieNotice(failure, tone: .danger).nessiePageMargin()
      } else if let note = row.note {
        NessieNotice(note, tone: .warning).nessiePageMargin()
      }
      if perTool {
        AppsAction(title: adminText("apps.agentAccess.chooseTools")) {
          showing = false
          session.open(agentPath(row.id, tools: true))
        }
      }
    }
  }

  private func set(_ agentID: String, enabled: Bool) {
    let entries = projection.grantable.map { $0.id }
    write.run(session, fallback: adminText("apps.agentAccess.writeFailed")) {
      var landed = 0
      do {
        for entry in entries {
          try await session.patch(
            "/api/v1/integrations/mcp/tools/\(adminSegment(entry))/policy-targets/\(adminSegment(agentID))",
            ["enabled": enabled])
          landed += 1
        }
      } catch let failure as ChatFailure where landed > 0 {
        turn += 1
        throw ChatFailure(
          message: adminText(
            "apps.agentAccess.partialWrite", ["landed": String(landed), "total": String(entries.count)])
            + " \(failure.message)")
      }
      turn += 1
    }
  }
}
