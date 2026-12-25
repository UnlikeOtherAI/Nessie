import NessieUI
import SwiftUI

/// Every agent the reader may see, by whose it is.
struct AdminAgentsList: View {
  private enum Scope: String, CaseIterable { case shared, mine, builtIn = "built-in" }

  let session: AdminSession
  @State private var scope: Scope
  @State private var removing: AdminAgentRecord?
  @State private var version = 0

  init(session: AdminSession) {
    self.session = session
    _scope = State(initialValue: Scope(rawValue: session.query["scope"] ?? "") ?? .shared)
  }

  private func title(_ scope: Scope) -> String {
    switch scope {
    case .mine: return adminText("agents.list.tabs.mine.label")
    case .shared: return adminText("agents.list.tabs.shared.label")
    case .builtIn: return adminText("agents.list.tabs.built-in.label")
    }
  }

  private var purpose: String {
    switch scope {
    case .mine: return adminText("agents.list.tabs.mine.description")
    case .shared: return adminText("agents.list.tabs.shared.description")
    case .builtIn: return adminText("agents.list.tabs.built-in.description")
    }
  }

  private var nothing: String {
    switch scope {
    case .mine: return adminText("agents.list.tabs.mine.empty")
    case .shared: return adminText("agents.list.tabs.shared.empty")
    case .builtIn: return adminText("agents.list.tabs.built-in.empty")
    }
  }

  private var path: String { "/api/v1/agents?listTab=\(scope.rawValue)&scope=all&limit=25" }

  var body: some View {
    AdminScreen(title: adminText("agents.list.title"), path: session.route.path, onRefresh: { await reload() }) {
      AdminAgentsHomeTabs(session: session)
      NessieButton(adminText("agents.list.newAgent"), icon: .plus, variant: .primary, fullWidth: true) {
        session.open("/admin/agents/new")
      }
      .nessiePageMargin()
      NessieSection {
        NessieListRow(
          adminText("workflows.workflows"), leading: .icon(.automations), accessory: .chevron
        ) { session.open("/admin/automations/workflows/designer?schema=2") }
      }
      NessieChipStrip {
        ForEach([Scope.mine, .shared, .builtIn], id: \.self) { item in
          NessieChip(title(item), isSelected: item == scope) { scope = item }
        }
      }
      AdminAgentFeed(session: session, path: path, version: version) { rows in
        if rows.isEmpty {
          NessieEmptyState(nothing, icon: .bot)
        } else {
          NessieSection(footer: purpose) {
            ForEach(rows, id: \.id) { row in
              AdminAgentsListRow(
                session: session, agent: AdminAgentRecord(row), showsVisibility: scope != .shared
              ) { removing = AdminAgentRecord(row) }
            }
          }
        }
      }
    }
    .adminAgentRemoval(session, agent: $removing) { version += 1 }
  }

  private func reload() async { version += 1 }
}

/// The three homes of the Agents section, which are pages of their own.
struct AdminAgentsHomeTabs: View {
  let session: AdminSession

  private var tabs: [NessieTab<String>] {
    var all = [NessieTab("/admin/agents", adminText("shell.adminNav.adminNavigation.items.agents"))]
    if session.viewer.isOwnerOrAdmin {
      all.append(NessieTab("/admin/site-agents", adminText("shell.adminNav.adminNavigation.items.siteAgents")))
    }
    all.append(NessieTab("/admin/agent-store", adminText("shell.adminNav.adminNavigation.items.agentStore")))
    return all
  }

  var body: some View {
    NessieTabStrip(selection: Binding(get: { "/admin/agents" }, set: { address in
      if address != "/admin/agents" { session.open(address) }
    }), tabs: tabs)
    .accessibilityLabel(adminText("shell.adminNav.adminNavigation.groups.agents"))
  }
}

private struct AdminAgentsListRow: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let showsVisibility: Bool
  let onDelete: () -> Void
  @State private var availability: AdminAgentAvailability?

  private var address: String { "/admin/agents/" + AdminAgentPath.part(agent.id) }

  private var menu: [NessieMenuItem] {
    var items: [NessieMenuItem] = []
    if availability?.repair == true {
      items.append(NessieMenuItem(adminText("agents.availability.repair"), icon: .settings) { session.open(address) })
    }
    if agent.canEdit(session.viewer) {
      let title = adminText("agents.list.deleteNamed", ["name": agent.name])
      items.append(NessieMenuItem(title, icon: .trash, destructive: true, action: onDelete))
    }
    return items
  }

  private var visibility: String {
    agent.isPrivate ? adminText("agents.visibility.private") : adminText("agents.visibility.shared")
  }

  var body: some View {
    HStack(spacing: NessieSpace.s0) {
      AdminAgentRow(
        session: session, name: agent.name, attachment: agent.picture(session.viewer),
        subtitle: AdminAgentWords.joined([agent.role, agent.status, agent.ownerLine, availability?.label]),
        meta: showsVisibility ? visibility : nil
      ) { session.open(address) }
      if !menu.isEmpty { NessieMoreButton(items: menu) }
    }
    .task(id: agent.id) { await watch() }
  }

  private func watch() async {
    guard AdminAgentAvailability.applies(to: agent) else { return }
    let owns = !agent.builtIn && agent.owner == session.viewer.userID
    while !Task.isCancelled && session.active {
      // A failed read leaves the state unknown, which is what the row then says.
      let value = (try? await session.get(AdminAgentPath.agent(agent.id, "/availability"))) ?? .null
      if Task.isCancelled { return }
      availability = AdminAgentAvailability(value, agent: agent, canRepair: owns)
      try? await Task.sleep(for: .seconds(30))
    }
  }
}
