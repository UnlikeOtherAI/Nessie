import NessieUI
import SwiftUI

/// The parts of an agent few people need: its files, memory, access and activity, and taking it elsewhere or away.
struct AdminAgentAdvanced: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let open: (AdminAgentSection) -> Void
  let reload: () -> Void
  @State private var packing = false
  @State private var removing: AdminAgentRecord?

  private var manages: Bool { !agent.builtIn && agent.canEdit(session.viewer) }

  private func icon(_ section: AdminAgentSection) -> NessieIconName {
    switch section {
    case .documents: return .fileText
    case .memories: return .brain
    case .access: return .accessRules
    default: return .history
    }
  }

  private func detail(_ section: AdminAgentSection) -> String {
    switch section {
    case .documents: return adminText("agentPage.advanced.documentsDescription")
    case .memories: return adminText("agentPage.advanced.memoriesDescription")
    case .access: return adminText("agentPage.advanced.accessDescription")
    default: return adminText("agentPage.advanced.activityDescription")
    }
  }

  var body: some View {
    NessieSection {
      ForEach(agent.surfaces, id: \.self) { section in
        NessieListRow(
          section.title, subtitle: detail(section), leading: .icon(icon(section)), accessory: .chevron
        ) { open(section) }
      }
    }
    if !agent.builtIn { AdminAgentTodosSwitch(session: session, agent: agent, reload: reload) }
    if manages {
      NessieSection {
        NessieListRow(
          adminText("agentPage.package.rowTitle"), subtitle: adminText("agentPage.package.rowBody"),
          leading: .icon(.download), accessory: .chevron, subtitleLines: 5
        ) { packing = true }
        NessieListRow(
          adminText("agentPage.settings.deleteAgent"), subtitle: adminText("agentPage.settings.deleteBody"),
          leading: .icon(.trash), destructive: true
        ) { removing = agent }
      }
      .nessieSheet(
        adminText("agentPage.package.title", ["name": agent.name]), isPresented: $packing, size: .large
      ) { AdminAgentPackage(session: session, agentID: agent.id) { packing = false } }
      .adminAgentRemoval(session, agent: $removing) { session.back() }
    }
  }
}

/// Whether an agent keeps to-dos, which an administrator decides.
struct AdminAgentTodosSwitch: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let reload: () -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var pressed: Bool?

  var body: some View {
    let allowed = session.viewer.isOwnerOrAdmin && agent.canEdit(session.viewer)
    NessieSection {
      NessieSwitchRow(
        adminText("agentPage.config.enableTodos"), detail: adminText("agentPage.config.todosHelp"),
        isOn: Binding(get: { pressed ?? agent.todosEnabled }, set: change), isBusy: actions.busy != nil,
        lockedReason: allowed ? nil : adminText("agentPage.config.todosOwnerOnly"))
    }
    .onChange(of: agent.todosEnabled) { pressed = nil }
    AdminAgentProblem(actions: actions)
  }

  private func change(_ next: Bool) {
    pressed = next
    actions.run("todos", session, fallback: adminText("agentPage.errors.saveFailed")) {
      do {
        try await session.put(AdminAgentPath.agent(agent.id), ["todosEnabled": next])
        reload()
      } catch {
        pressed = nil
        throw error
      }
    }
  }
}

/// What a package of the agent would hold, and the file itself.
private struct AdminAgentPackage: View {
  let session: AdminSession
  let agentID: String
  let close: () -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var summary: ChatValue?
  @State private var problem: String?
  @State private var attempt = 0
  @State private var shared: DocsSharedFile?

  private var path: String { AdminAgentPath.agent(agentID, "/package") }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminAgentLine(adminText("agentPage.package.intro"))
      if let summary {
        contents(summary)
      } else if let problem {
        NessieErrorState(problem, layout: .inline) { attempt += 1 }
      } else {
        NessieSpinner()
      }
    }
    .task(id: attempt) { await read() }
    .interactiveDismissDisabled(actions.busy != nil)
    .sheet(item: $shared, onDismiss: close) { DocsShareSheet(url: $0.url) }
  }

  private func read() async {
    problem = nil
    do {
      summary = try await session.get(path + "/summary")
    } catch {
      guard !Task.isCancelled else { return }
      let refused = (error as? ChatFailure)?.code == "AGENT_STORE_NOT_PUBLISHABLE"
      problem = refused
        ? adminText("agentPage.package.refused")
        : session.errorMessage(error, fallback: adminText("agentPage.package.failed"))
    }
  }

  private func line(_ row: ChatValue) -> String {
    let documents = row["documents"].count
    let checklists = row["checklists"].count
    let schedules = row["schedules"].count
    return AdminAgentWords.joined([
      documents == 0 ? nil : AdminAgentWords.adminCount("agentPage.package.documents", documents),
      checklists == 0 ? nil : AdminAgentWords.adminCount("agentPage.package.checklists", checklists),
      schedules == 0 ? nil : AdminAgentWords.adminCount("agentPage.package.schedules", schedules),
      row["picture"].yes ? adminText("agentPage.package.picture") : adminText("agentPage.package.noPicture"),
    ])
  }

  private func omission(_ item: ChatValue) -> String {
    let kind = item["kind"].text
    let name = item["name"].text
    let words = ["agent": item["agent"].text, "name": name]
    return kind == "sub_agent" && !name.isEmpty
      ? adminText("agentPage.package.leftOut.sub_agent_named", words)
      : adminText("agentPage.package.leftOut." + kind, words)
  }

  @ViewBuilder private func contents(_ data: ChatValue) -> some View {
    let agents = data["agents"].items
    NessieSection {
      ForEach(agents, id: \.id) { row in
        NessieListRow(
          row["name"].text, subtitle: line(row),
          meta: row["lead"].yes && agents.count > 1 ? adminText("agentPage.package.lead") : nil,
          leading: .icon(.bot), subtitleLines: 3)
      }
    }
    if !data["skills"].items.isEmpty {
      let names = data["skills"].items.map(\.text).joined(separator: ", ")
      AdminAgentLine(adminText("agentPage.package.skills", ["names": names]))
    }
    if !data["leftOut"].items.isEmpty {
      AdminAgentNote(
        data["leftOut"].items.map(omission).joined(separator: "\n"),
        title: adminText("agentPage.package.leftOutTitle"), tone: .warning)
    }
    AdminAgentLine(adminText("agentPage.package.next"))
    AdminAgentProblem(actions: actions)
    let busy = actions.busy != nil
    AdminAgentButton(
      busy ? adminText("agentPage.package.downloading") : adminText("agentPage.package.download"),
      icon: .download, variant: .primary, busy: busy
    ) { download(data["fileName"].text) }
  }

  private func download(_ fileName: String) {
    actions.run("download", session, fallback: adminText("agentPage.package.failed")) {
      let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      let target = folder.appendingPathComponent(DocsDownload.cleanName(fileName))
      try await session.api.download(path, to: target)
      shared = DocsSharedFile(url: target)
    }
  }
}
