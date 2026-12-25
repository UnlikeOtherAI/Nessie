import NessieUI
import SwiftUI

/// One agent: who it is, how it is set up, and everything that belongs to it.
struct AdminAgentDetail: View {
  let session: AdminSession
  let agentID: String
  @State private var version = 0
  @State private var name = ""

  var body: some View {
    AdminScreen(
      title: name.isEmpty ? adminText("agents.detail.title") : name, path: session.route.path,
      onRefresh: { await reload() }
    ) {
      AdminAgentLoad(
        session: session, path: AdminAgentPath.agent(agentID), version: version,
        failure: adminText("agents.detail.loadFailed"), missing: adminText("agents.detail.notFound")
      ) { answer in
        let agent = AdminAgentRecord(answer["data"])
        let team = agent.value["teamId"].text
        if agent.id == agentID, team.isEmpty || team == session.viewer.teamID {
          AdminAgentPrepared(session: session, agent: agent) { version += 1 }
            .onAppear { name = agent.name }
            .onChange(of: agent.name) { name = agent.name }
        } else {
          NessieEmptyState(adminText("agents.detail.notFound"), icon: .bot)
        }
      }
    }
  }

  @MainActor private func reload() async { version += 1 }
}

/// Waits for an agent's files before its settings are drawn, so nobody types over words that were not read yet.
private struct AdminAgentPrepared: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let reload: () -> Void
  @StateObject private var files: AdminAgentFiles

  @MainActor init(session: AdminSession, agent: AdminAgentRecord, reload: @escaping () -> Void) {
    self.session = session
    self.agent = agent
    self.reload = reload
    _files = StateObject(wrappedValue: AdminAgentFiles(session: session, agent: agent))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if files.settled {
        AdminAgentPage(session: session, agent: agent, files: files, reload: reload).id(files.readable)
      } else {
        NessieSkeleton(.detail, count: 4)
      }
    }
    .task { await files.load() }
  }
}

private struct AdminAgentPage: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  @ObservedObject var files: AdminAgentFiles
  let reload: () -> Void
  @StateObject private var form: AdminAgentForm
  @StateObject private var assistant: AdminAgentAssistant
  @StateObject private var actions = AdminAgentActions()
  @State private var section: AdminAgentSection
  @State private var managed = false
  @State private var portrait = false
  @State private var asking = false

  @MainActor init(
    session: AdminSession, agent: AdminAgentRecord, files: AdminAgentFiles, reload: @escaping () -> Void
  ) {
    self.session = session
    self.agent = agent
    self.files = files
    self.reload = reload
    let form = AdminAgentForm(
      session: session, agent: agent, modelOnly: files.modelOnly, funding: files.funding,
      documents: files.readable ? files.documents : .null, instructionsReadable: files.readable)
    _form = StateObject(wrappedValue: form)
    _assistant = StateObject(wrappedValue: AdminAgentAssistant(form: form))
    _section = State(initialValue: AdminAgentSection(rawValue: session.query["tab"] ?? "") ?? .about)
    _asking = State(initialValue: session.query["assistant"] == "chat")
  }

  private var canEdit: Bool { !agent.builtIn && agent.canEdit(session.viewer) }
  private var tabs: [AdminAgentSection] { agent.tabs(managed: managed) }
  private var shown: AdminAgentSection {
    (tabs + agent.surfaces).contains(section) ? section : .about
  }
  private var canAsk: Bool {
    canEdit && files.readable && files.documents["core"]["state"].text != "draft_pending"
      && ![.skills, .memories].contains(shown)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminAgentHeading(
        session: session, agent: agent, canEdit: canEdit, ask: canAsk ? { asking = true } : nil,
        picture: canEdit && agent.showsPicture(session.viewer) ? { portrait = true } : nil)
      NessieTabStrip(
        selection: Binding(get: { shown.tab }, set: { select($0) }),
        tabs: tabs.map { NessieTab($0, $0.title) }
      )
      .accessibilityLabel(adminText("agentPage.tabs.ariaLabel"))
      if shown.isSurface {
        NessieSection(shown.title) {
          NessieListRow(adminText("agentPage.advanced.back"), leading: .icon(.back)) { select(.advanced) }
        }
      }
      if canEdit { proposal }
      status
      content
    }
    .task {
      await form.loadModels()
      if agent.builtIn { await findSources() }
    }
    .onChange(of: form.revision) { reload() }
    .onChange(of: form.staleDocuments) { Task { await files.readDocuments() } }
    .onChange(of: files.documents) { form.adopt(files.documents) }
    .onDisappear { form.seal() }
    .nessieSheet(adminText("agents.avatar.editTitle"), isPresented: $portrait, size: .large) {
      AdminAgentPortrait(
        session: session, agent: agent, draft: form.draft, changed: reload, close: { portrait = false })
    }
    .nessieSheet(adminText("agents.designer.assistant"), isPresented: $asking, size: .large) {
      AdminAgentAssistantChat(
        session: session, assistant: assistant, context: .about(shown), reveal: reveal)
      proposal
    }
  }

  private func select(_ next: AdminAgentSection) {
    guard next != section else { return }
    form.seal()
    section = next
  }

  /// The page behind the assistant turns to what it is about to change.
  private func reveal(_ tool: String) {
    switch tool {
    case "toggle_tool", "batch_toggle_tools", "set_tool_selection": select(.access)
    case "set_model", "set_name", "set_role", "set_system_prompt": select(.about)
    default: break
    }
  }

  /// A built-in agent has triggers only when something of Nessie's own starts it.
  private func findSources() async {
    let path = "/api/v1/workflows/agents/" + AdminAgentPath.part(agent.id) + "/managed-run-sources"
    let sources = try? await session.get(path)
    if !Task.isCancelled { managed = !(sources?.items.isEmpty ?? true) }
  }

  @ViewBuilder private var proposal: some View {
    let fields = form.proposal
    if !fields.isEmpty {
      let names = AdminAgentWords.list(fields.map(\.label))
      AdminAgentNote(adminText("agentPage.proposal.body", ["fields": names])) {
        NessieButton(adminText("agentPage.proposal.apply"), variant: .primary, size: .compact) { form.apply() }
        NessieButton(adminText("agentPage.proposal.discard"), size: .compact) { form.discard() }
      }
    }
  }

  @ViewBuilder private var status: some View {
    switch form.saving {
    case .idle: EmptyView()
    case .saving: AdminAgentLine(adminText("common.autosave.saving"))
    case .saved: AdminAgentLine(adminText("common.autosave.saved"))
    case .failed:
      AdminAgentNote(form.problem ?? adminText("common.autosave.failed"), tone: .danger) {
        if form.canRetry {
          NessieButton(adminText("common.autosave.retry"), size: .compact) { form.retry() }
        }
      }
    }
  }

  @ViewBuilder private var content: some View {
    switch shown {
    case .about: AdminAgentAbout(session: session, agent: agent, form: form, files: files, open: select)
    case .advanced: AdminAgentAdvanced(session: session, agent: agent, open: select, reload: reload)
    case .documents: AdminAgentKnowledge(session: session, agent: agent, files: files)
    case .activity: AdminAgentActivity(session: session, agentID: agent.id)
    case .access: AdminAgentAccess(session: session, agent: agent, proposed: $form.proposedTools, reload: reload)
    case .memories: AdminAgentMemories(session: session, agent: agent)
    case .skills: AdminAgentSkills(session: session, agent: agent)
    case .todos: AdminAgentTodos(session: session, agent: agent, reload: reload)
    case .helpers: AdminAgentHelpers(session: session, agent: agent)
    case .schedule: AdminAgentSchedule(session: session, agent: agent)
    }
  }
}

/// Who the agent is and what may be done with it from any of its sections.
private struct AdminAgentHeading: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let canEdit: Bool
  let ask: (() -> Void)?
  let picture: (() -> Void)?
  @StateObject private var actions = AdminAgentActions()

  private var address: String { "/admin/agents/" + AdminAgentPath.part(agent.id) }
  private var copies: Bool { !canEdit && !agent.builtIn && !agent.isPrivate }

  private var detail: String {
    let owner = agent.builtIn
      ? adminText("agentPage.builtIn.provided")
      : agentOwnership(agent.value, viewerID: session.viewer.userID)
    return AdminAgentWords.joined([
      agent.role, agent.status, owner,
      canEdit || agent.builtIn ? nil : adminText("agentPage.about.askManager"),
    ])
  }

  var body: some View {
    NessieSection {
      AdminAgentRow(
        session: session, name: agent.name, attachment: agent.picture(session.viewer), subtitle: detail,
        subtitleLines: 6, accessory: picture == nil ? .none : .chevron, action: picture)
      if let ask {
        NessieListRow(
          adminText("agents.designer.assistant"), leading: .icon(.sparkles), accessory: .chevron, action: ask)
      }
      if canEdit { publishing }
      if copies {
        let copying = actions.busy == "copy"
        NessieListRow(
          copying ? adminText("agentPage.header.copying") : adminText("agentPage.header.createCopy"),
          leading: .icon(.copy), action: actions.busy == nil ? copy : nil)
      }
    }
    if !agent.builtIn {
      AdminAgentRunning(session: session, agentID: agent.id)
    }
    AdminAgentProblem(actions: actions)
    if !agent.builtIn || agent.value["dmAddressable"].yes {
      AdminAgentButton(
        adminText("agentPage.header.openConversation"), icon: .message, variant: .primary,
        busy: actions.busy == "conversation", enabled: actions.busy == nil
      ) {
        actions.run("conversation", session, fallback: adminText("agentPage.header.openConversationFailed")) {
          try await AdminAgentDoorway.open(agent, session)
        }
      }
    }
  }

  private func copy() {
    actions.run("copy", session, fallback: adminText("agentPage.header.copyFailed")) {
      let copy = try await session.post(AdminAgentPath.agent(agent.id, "/clone"))
      session.open("/admin/agents/" + AdminAgentPath.part(copy.id))
    }
  }

  /// Publishing starts on the agent. A reason it cannot be published is said on the row.
  private var publishing: some View {
    AdminAgentLoad(session: session, path: AdminAgentPath.agent(agent.id, "/store"), quiet: true) { answer in
      let refused = answer["data"]["publishable"].yes ? nil : reason(answer["data"]["notPublishableReason"].text)
      NessieListRow(
        adminText("agentStore.doorway.publish"), subtitle: refused, leading: .icon(.agentStore),
        accessory: refused == nil ? .chevron : .none,
        action: refused == nil ? { session.open(address + "/publish") } : nil)
    }
  }

  private func reason(_ reason: String) -> String? {
    switch reason {
    case "built_in": return adminText("agentStore.doorway.notPublishableBuiltIn")
    case "external_product": return adminText("agentStore.doorway.notPublishableExternal")
    case "helper": return adminText("agentStore.doorway.notPublishableHelper")
    case "local_model": return adminText("agentStore.doorway.notPublishableLocal")
    case "not_yours_to_edit": return adminText("agentStore.doorway.notPublishableNotYours")
    default: return nil
    }
  }
}

/// What the agent is doing this moment, and the way to stop it.
private struct AdminAgentRunning: View {
  let session: AdminSession
  let agentID: String
  @StateObject private var actions = AdminAgentActions()

  var body: some View {
    AdminAgentLoad(
      session: session, path: AdminAgentPath.agent(agentID, "/status"), version: actions.version, poll: 10,
      quiet: true
    ) { answer in
      let run = answer["data"]["currentRunId"].text
      let tool = answer["data"]["currentToolName"].text
      if !run.isEmpty {
        if !tool.isEmpty { AdminAgentLine(adminText("agentPage.status.using", ["tool": tool])) }
        let stopping = actions.busy != nil
        AdminAgentButton(
          stopping ? adminText("common.runStop.stopping") : adminText("common.runStop.stop"), icon: .stop,
          busy: stopping
        ) {
          actions.run("stop", session) {
            try await session.post("/api/v1/agents/runs/" + AdminAgentPath.part(run) + "/cancel")
            actions.refresh()
          }
        }
        if actions.problem != nil {
          AdminAgentNote(adminText("common.runStop.failed"), tone: .danger, onDismiss: { actions.clear() })
        }
      }
    }
  }
}
