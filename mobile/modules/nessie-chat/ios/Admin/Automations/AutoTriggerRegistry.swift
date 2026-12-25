import SwiftUI

/// Whom a new trigger wakes when the editor is opened from somewhere, and what it already knows.
struct AutoTriggerTarget {
  var agentID = ""
  var installationID = ""
  var channelID = ""
  var name = ""
  /// The space, folder and pages a document trigger is opened on.
  var document: AutoDocumentForm?
  /// The person has nothing to choose: it was opened from that very agent or workflow.
  var locked = true

  static func installation(_ id: String) -> AutoTriggerTarget { AutoTriggerTarget(installationID: id) }
  static func agent(_ id: String) -> AutoTriggerTarget { AutoTriggerTarget(agentID: id) }
}

/// The names behind a trigger's ids: agents, conversations and workflows (`useTriggerRegistry`).
@MainActor final class AutoTriggerRegistry: ObservableObject {
  @Published private(set) var agents: [ChatValue] = []
  @Published private(set) var channels: [ChatValue] = []
  @Published private(set) var installations: [ChatValue] = []
  @Published private(set) var templates: [ChatValue] = []
  @Published private(set) var projects: [ChatValue] = []
  /// The editor chooses its first agent and conversation from these, so it waits for them.
  @Published private(set) var loaded = false
  @Published private(set) var failed = false

  func load(_ session: AdminSession) async {
    failed = false
    let admin = session.viewer.isOwnerOrAdmin
    async let listed = read(session, "/api/v1/agents")
    async let assistant = read(session, "/api/v1/messaging/personal-assistant")
    async let rooms = read(session, "/api/v1/messaging/channels")
    async let work = read(session, "/api/v1/tasks/projects")
    async let placed = read(session, admin ? "/api/v1/workflows/workflow-installations?limit=100" : nil)
    async let designs = read(session, admin ? "/api/v1/workflows?limit=100" : nil)
    let (agentList, own, channelList) = await (listed, assistant, rooms)
    let (projectList, installationList, templateList) = await (work, placed, designs)
    guard !Task.isCancelled else { return }
    guard let agentList, let channelList else {
      failed = !loaded
      return
    }
    // The agents list leaves out the person's own assistant, which holds triggers too.
    let mine = own?["agent"] ?? .null
    let known = agentList.items.contains { $0.id == mine.id }
    agents = mine.id.isEmpty || known ? agentList.items : agentList.items + [mine]
    channels = channelList.items
    projects = projectList?.items ?? projects
    installations = installationList?.items ?? installations
    templates = templateList?.items ?? templates
    loaded = true
  }

  private func read(_ session: AdminSession, _ path: String?) async -> ChatValue? {
    guard let path else { return nil }
    return try? await session.get(path)
  }

  /// The same registry, with fewer to choose from.
  func narrowed(agents: [ChatValue], channels: [ChatValue]) -> AutoTriggerRegistry {
    let registry = AutoTriggerRegistry()
    registry.agents = agents
    registry.channels = channels
    registry.projects = projects
    registry.loaded = true
    return registry
  }

  func agent(_ id: String) -> ChatValue? { id.isEmpty ? nil : agents.first { $0.id == id } }
  func channel(_ id: String) -> ChatValue? { id.isEmpty ? nil : channels.first { $0.id == id } }

  /// "Nightly digest · 1a2b3c4d".
  func installationName(_ installation: ChatValue) -> String {
    let short = String(installation.id.prefix(8))
    let template = templates.first { $0.id == installation["workflowTemplateId"].text }
    guard let name = Auto.filled(template?["name"].text) else {
      return adminText("triggers.target.workflow", ["id": short])
    }
    return name + " · " + short
  }

  /// Whom a trigger wakes and where, in one line (`formatTriggerTarget`).
  func target(_ trigger: ChatValue) -> String {
    let agentID = trigger["agentId"].text
    if !agentID.isEmpty {
      let name = Auto.filled(agent(agentID)?["name"].text) ?? trigger["agentName"].text
      if name.isEmpty { return adminText("triggers.target.agent", ["id": String(agentID.prefix(8))]) }
      guard let channel = self.channel(trigger["targetChannelId"].text) else { return name }
      return adminText("triggers.target.agentInChannel", ["agent": name, "channel": Self.channelName(channel)])
    }
    let workflow = trigger["workflowInstallationId"].text
    if workflow.isEmpty { return adminText("triggers.target.unassigned") }
    if let installation = installations.first(where: { $0.id == workflow }) { return installationName(installation) }
    return adminText("triggers.target.workflowLower", ["id": String(workflow.prefix(8))])
  }

  /// Channels of the same name in two projects are told apart by their project.
  static func channelName(_ channel: ChatValue) -> String {
    let label = channel["label"].text
    if channel["type"].text == "dm" { return label }
    let project = channel["projectName"].text
    return channel["scope"].text == "project" && !project.isEmpty ? project + " / #" + label : "#" + label
  }

  /// The name a person knows an agent by: a built-in one by its product name (`agentDisplayName`).
  static func agentName(_ agent: ChatValue) -> String {
    let assistant = agent["agentKind"].text == "personal_assistant"
    switch agent["systemManaged"].yes ? agent["systemSlug"].text : "" {
    case "app-release-agent": return adminText("agents.identity.blueprints.appReleaseAgent")
    case "agent-designer": return adminText("agents.identity.blueprints.agentDesigner")
    case "dashboard-designer": return adminText("agents.identity.blueprints.dashboardDesigner")
    case "delivery-manager": return adminText("agents.identity.blueprints.deliveryManager")
    case "cfo": return adminText("agents.identity.blueprints.cfo")
    default: return assistant ? adminText("agents.personalAssistant.title") : agent["name"].text
    }
  }

  /// An ordinary, live, public channel of a project: everybody who reads a ticket or document can open it.
  static func isProjectRoom(_ channel: ChatValue) -> Bool {
    channel["type"].text == "standard" && channel["systemChannelType"].text.isEmpty
      && !channel["isGroupDm"].yes && channel["scope"].text != "standalone"
      && channel["visibility"].text == "public" && channel["archivedAt"].text.isEmpty
  }

  /// A room whose repository can be connected from it (`isRepositorySetupChannel`).
  static func isRepositoryRoom(_ channel: ChatValue?) -> Bool {
    guard let channel else { return false }
    return channel["type"].text == "standard" && channel["scope"].text == "project"
      && !channel["projectId"].text.isEmpty && channel["systemChannelType"].text.isEmpty
      && channel["archivedAt"].text.isEmpty && !channel["isGroupDm"].yes
  }
}
