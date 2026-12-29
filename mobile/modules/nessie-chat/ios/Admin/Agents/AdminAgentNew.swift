import NessieUI
import SwiftUI

/// Making an agent, by describing it or by setting every option.
struct AdminAgentNew: View {
  private enum Mode: String { case create, configure }

  let session: AdminSession
  @StateObject private var form: AdminAgentForm
  @StateObject private var assistant: AdminAgentAssistant
  @StateObject private var actions = AdminAgentActions()
  @State private var mode: Mode
  @State private var picture = ""
  @State private var picking = false
  @State private var choosing = false
  @State private var more = false
  @State private var tools = false
  @State private var made: ChatValue?

  @MainActor init(session: AdminSession) {
    self.session = session
    let form = AdminAgentForm(session: session)
    _form = StateObject(wrappedValue: form)
    _assistant = StateObject(wrappedValue: AdminAgentAssistant(form: form))
    let advanced = session.viewer.raw["user"]["preferences"]["agentSetupMode"].text == "advanced"
    _mode = State(initialValue: Mode(rawValue: session.query["mode"] ?? "") ?? (advanced ? .configure : .create))
  }

  private var name: String {
    form.draft.name.agentTrimmed.isEmpty ? adminText("agentSetup.draft.untitled") : form.draft.name.agentTrimmed
  }

  var body: some View {
    AdminScreen(title: made?["name"].text ?? adminText("agentPage.create.newAgent"), path: session.route.path) {
      if let made { conversation(made) } else { draft }
    }
    .task {
      async let models: Void = form.loadModels()
      async let catalog: Void = form.loadTools()
      _ = await (models, catalog)
    }
    .task(id: form.draft.shared ? nil : form.privateModelRetry) { await form.loadOwned() }
    .nessieSheet(adminText("agentSetup.advancedForm.tools"), isPresented: $tools, size: .large) { toolSheet }
  }

  @ViewBuilder private var draft: some View {
    NessieSegmentedControl(
      adminText("agentSetup.newAgent.ariaLabel"), selection: Binding(get: { mode }, set: choose),
      options: [
        NessieOption(Mode.create, adminText("agentSetup.newAgent.create")),
        NessieOption(Mode.configure, adminText("agentSetup.newAgent.advanced")),
      ]
    )
    .nessiePageMargin()
    if mode == .create {
      AdminAgentAssistantChat(
        session: session, assistant: assistant, context: .newAgent, guided: true, configure: { choose(.configure) })
      summary
    } else {
      configuration
    }
    footer
  }

  private func choose(_ next: Mode) {
    guard next != mode else { return }
    mode = next
    let kept = next == .configure ? "advanced" : "simple"
    Task { _ = try? await session.patch("/api/auth/me/preferences", ["agentSetupMode": kept]) }
  }

  @ViewBuilder private var summary: some View {
    if form.draft.started {
      NessieSection(adminText("agentSetup.draft.title")) {
        AdminAgentRow(
          session: session, name: name, attachment: picture,
          subtitle: AdminAgentWords.joined([form.draft.role.agentTrimmed] + facts, "\n"), subtitleLines: 6,
          accessory: .chevron
        ) { choose(.configure) }
      }
      AdminAgentButton(adminText("agentSetup.draft.edit"), icon: .pencil) { choose(.configure) }
    } else {
      NessieSectionHeader(adminText("agentSetup.draft.title"))
      AdminAgentLine(adminText("agentSetup.draft.empty"))
    }
  }

  private var facts: [String] {
    var facts = [form.selected?.name ?? ""]
    if !web.isEmpty {
      facts.append(webOn > 0 ? adminText("agentSetup.draft.webOn") : adminText("agentSetup.draft.webOff"))
    }
    facts.append(form.draft.shared ? adminText("agentSetup.draft.shared") : adminText("agentSetup.draft.private"))
    return facts
  }

  @ViewBuilder private var configuration: some View {
    NessieSectionHeader(adminText("agentSetup.advancedForm.identity"))
    portrait
    AdminAgentIdentityFields(form: form)
    NessieSectionHeader(adminText("agentSetup.advancedForm.behaviour"))
    AdminAgentBehaviourFields(form: form)
    NessieSectionHeader(adminText("agentSetup.advancedForm.model"))
    AdminAgentModelFields(session: session, form: form, choosing: $choosing, more: $more)
    access
  }

  @ViewBuilder private var portrait: some View {
    NessieSection {
      AdminAgentRow(
        session: session, name: name, attachment: picture, subtitle: adminText("agents.avatar.draftHint"),
        subtitleLines: 6, accessory: .none)
      NessieListRow(
        picture.isEmpty ? adminText("agents.avatar.uploadAvatar") : adminText("agents.avatar.replace"),
        leading: .icon(.upload)
      ) { picking = true }
      if !picture.isEmpty {
        NessieListRow(adminText("agents.avatar.removeImage"), leading: .icon(.trash), destructive: true) {
          picture = ""
        }
      }
    }
    .disabled(actions.busy != nil)
    .adminAgentPhoto(
      $picking, name: name, saving: actions.busy == "picture", problem: actions.problem,
      unreadable: { actions.fail("picture", adminText("agents.avatar.chooseImage")) }, use: upload)
    AdminAgentProblem(actions: actions, only: "picture")
  }

  private func upload(_ png: Data) async -> Bool {
    do {
      picture = try await adminAgentUpload(session, png)
      actions.clear()
      return true
    } catch {
      actions.fail("picture", session.errorMessage(error, fallback: adminText("agents.avatar.uploadFailed")))
      return false
    }
  }

  // MARK: Access

  /// The plain ways to look at the public web, which one switch turns on together.
  private var web: [AdminAgentTool] {
    form.toolCatalog?.groups.first { $0.id == "web" }?.tools
      .filter { $0.builtIn && !$0.allowMode && !$0.locked } ?? []
  }

  private var webOn: Int { web.filter { AdminAgentToolPolicy.isOn($0, form.draft.tools) }.count }

  private var access: some View {
    NessieSection(adminText("agentSetup.advancedForm.access")) {
      if !web.isEmpty {
        let some = webOn > 0 && webOn < web.count
        let count = ["enabled": String(webOn), "total": String(web.count)]
        NessieSwitchRow(
          adminText("agentSetup.web.label"),
          detail: some ? adminText("agents.designer.tools.enabledCount", count) : nil,
          isOn: Binding(
            get: { webOn == web.count },
            set: { on in for tool in web { form.toggle(tool.key, on) } }))
      }
      NessieSwitchRow(
        adminText("agentSetup.advancedForm.shared"), detail: adminText("agentSetup.advancedForm.sharedHelp"),
        isOn: $form.draft.shared)
      NessieSwitchRow(
        adminText("agentPage.config.enableTodos"), isOn: $form.draft.todos,
        lockedReason: session.viewer.isOwnerOrAdmin ? nil : adminText("agentPage.config.todosOwnerOnly"))
      NessieListRow(adminText("agentSetup.advancedForm.tools"), leading: .icon(.tools), accessory: .chevron) {
        tools = true
      }
    }
  }

  @ViewBuilder private var toolSheet: some View {
    if let catalog = form.toolCatalog {
      AdminAgentToolPicker(groups: catalog.groups, state: form.draft.tools) { form.toggle($0, $1) }
    } else if let problem = form.toolProblem {
      NessieErrorState(problem, layout: .inline) { Task { await form.loadTools() } }
    } else {
      NessieSpinner(adminText("agents.designer.tools.loading"))
    }
  }

  // MARK: Creating

  @ViewBuilder private var footer: some View {
    AdminAgentProblem(actions: actions, only: "create")
    if form.waitingForTools, let problem = form.toolProblem {
      NessieErrorState(problem, layout: .inline) { Task { await form.loadTools() } }
    } else if let blocker = form.blocker {
      AdminAgentLine(blocker)
    }
    let creating = actions.busy == "create"
    AdminAgentButton(
      creating ? adminText("agentPage.create.creating") : adminText("agentPage.create.createAgent"),
      variant: .primary, busy: creating, enabled: form.blocker == nil && actions.busy == nil, action: create)
    if form.draft.started || !assistant.messages.isEmpty || !picture.isEmpty {
      AdminAgentButton(adminText("agentSetup.draft.startOver"), enabled: actions.busy == nil) {
        assistant.clear()
        form.startOver()
        picture = ""
        actions.clear()
      }
    }
  }

  private func create() {
    guard let body = form.body(picture: picture) else { return }
    actions.run("create", session, fallback: adminText("agentPage.errors.createFailed")) {
      let agent = try await session.post("/api/v1/agents", body)
      assistant.clear()
      form.forgetKept()
      made = agent
      await open(agent)
    }
  }

  /// A new agent starts in its conversation. When that cannot be opened, the agent is there all the same.
  private func open(_ agent: ChatValue) async {
    do {
      try await AdminAgentDoorway.open(AdminAgentRecord(agent), session)
    } catch {
      let values = ["name": agent["name"].text, "action": adminText("agentPage.header.openConversation")]
      actions.fail("conversation", adminText("agentPage.create.conversationFailed", values))
    }
  }

  @ViewBuilder private func conversation(_ agent: ChatValue) -> some View {
    if actions.failed == "conversation" {
      AdminAgentProblem(actions: actions)
      AdminAgentButton(adminText("agentPage.header.openConversation"), variant: .primary) {
        actions.clear()
        Task { await open(agent) }
      }
    } else {
      NessieSpinner(adminText("agentPage.create.openingConversation", ["name": agent["name"].text]))
    }
  }
}

/// The way into a one-to-one conversation with an agent.
enum AdminAgentDoorway {
  static func open(_ agent: AdminAgentRecord, _ session: AdminSession) async throws {
    var channel = agent.home
    if channel.isEmpty {
      let body: [String: Any] = ["agentIds": [agent.id], "userIds": [String]()]
      channel = try await session.post("/api/v1/messaging/channels/conversations", body).id
    }
    session.open("/channels/" + AdminAgentPath.part(channel))
  }
}
