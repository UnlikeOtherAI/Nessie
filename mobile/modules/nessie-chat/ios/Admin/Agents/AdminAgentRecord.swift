import SwiftUI

/// One section of an agent's page. The last four open from Advanced.
enum AdminAgentSection: String, CaseIterable, Hashable {
  case about, skills, todos
  case helpers = "sub-agents"
  case schedule, advanced, documents, memories, access, activity

  static let surfaces: [AdminAgentSection] = [.documents, .memories, .access, .activity]

  var isSurface: Bool { Self.surfaces.contains(self) }
  /// The tab that stays chosen while the section is open.
  var tab: AdminAgentSection { isSurface ? .advanced : self }

  var title: String {
    switch self {
    case .about: return adminText("agentPage.tabs.about")
    case .skills: return adminText("agentPage.tabs.skills")
    case .todos: return adminText("agentPage.tabs.todos")
    case .helpers: return adminText("agentPage.tabs.subAgents")
    case .schedule: return adminText("agentPage.tabs.schedule")
    case .advanced: return adminText("agentPage.tabs.advanced")
    case .documents: return adminText("agentPage.tabs.documents")
    case .memories: return adminText("agentPage.tabs.memories")
    case .access: return adminText("agentPage.tabs.access")
    case .activity: return adminText("agentPage.tabs.activity")
    }
  }

  /// What the assistant is told about the section a person is looking at.
  var context: String {
    switch self {
    case .about: return adminText("agentPage.assistant.context.about")
    case .skills: return adminText("agentPage.assistant.context.skills")
    case .todos: return adminText("agentPage.assistant.context.todos")
    case .helpers: return adminText("agentPage.assistant.context.subAgents")
    case .schedule: return adminText("agentPage.assistant.context.schedule")
    case .advanced: return adminText("agentPage.assistant.context.advanced")
    case .documents: return adminText("agentPage.assistant.context.documents")
    case .memories: return adminText("agentPage.assistant.context.memories")
    case .access: return adminText("agentPage.assistant.context.access")
    case .activity: return adminText("agentPage.assistant.context.activity")
    }
  }
}

/// An agent as the API describes it, with the rules about who may do what to it.
struct AdminAgentRecord: Equatable {
  enum Ownership { case system, personal, person, team }

  let value: ChatValue
  init(_ value: ChatValue) { self.value = value }

  var id: String { value.id }
  var name: String { value["name"].text }
  var role: String { value["role"].text }
  var owner: String { value["ownerUserId"].text }
  var kind: String { value["agentKind"].text }
  var slug: String { value["systemSlug"].text }
  var provider: String { value["provider"].text }
  var isPrivate: Bool { value["visibility"].text == "private" }
  var isAssistant: Bool { kind == "personal_assistant" }
  var builtIn: Bool { value["systemManaged"].yes }
  var todosEnabled: Bool { value["todosEnabled"].yes }
  var localBinding: String { value["localInferenceBindingId"].text }

  var ownership: Ownership {
    if builtIn || isAssistant { return .system }
    if isPrivate { return .personal }
    return owner.isEmpty ? .team : .person
  }

  func canEdit(_ viewer: AdminViewer) -> Bool {
    let own = !viewer.userID.isEmpty && owner == viewer.userID
    switch ownership {
    case .system: return false
    case .personal: return own
    case .person: return viewer.isOwnerOrAdmin || own
    case .team: return true
    }
  }

  /// Somebody else's personal assistant keeps its picture to its owner.
  func showsPicture(_ viewer: AdminViewer) -> Bool {
    !isAssistant || (!viewer.userID.isEmpty && owner == viewer.userID)
  }

  func picture(_ viewer: AdminViewer) -> String {
    showsPicture(viewer) ? value["avatarAttachmentId"].text : ""
  }

  /// Where a private agent talks with its owner.
  var home: String {
    guard isPrivate else { return "" }
    let channel = value["homeChannelId"].text
    return channel.isEmpty ? value["channelIds"].items.first?.text ?? "" : channel
  }

  func tabs(managed: Bool) -> [AdminAgentSection] {
    let all: [AdminAgentSection] = [.about, .skills, .todos, .helpers, .schedule, .advanced]
    guard builtIn else {
      return value["parentAgentId"].text.isEmpty ? all : all.filter { $0 != .helpers }
    }
    return all.filter { tab in
      switch tab {
      case .todos: return isAssistant || !slug.isEmpty
      case .schedule: return managed
      case .helpers: return slug == "delivery-manager"
      default: return true
      }
    }
  }

  var surfaces: [AdminAgentSection] { builtIn ? [.access] : AdminAgentSection.surfaces }

  var status: String {
    switch value["status"].text {
    case "thinking": return adminText("agents.identity.status.thinking")
    case "executing": return adminText("agents.identity.status.executing")
    case "waiting_approval": return adminText("agents.identity.status.waiting_approval")
    case "waiting_input": return adminText("agents.identity.status.waiting_input")
    case "error": return adminText("agents.identity.status.error")
    case "offline": return adminText("agents.identity.status.offline")
    default: return adminText("agents.identity.status.idle")
    }
  }

  /// Who runs the agent, as the list says it.
  var ownerLine: String {
    if builtIn { return adminText("agents.ownership.providedByNessie") }
    guard value["owner"] != .null else { return adminText("agents.overhaul.managedByTeam") }
    let name = AdminAgentPeople.name(value["owner"]["displayName"].text)
      ?? adminText("agents.ownership.unnamedMember")
    let owned = adminText("agents.ownership.ownedByNamed", ["name": name])
    guard value["owner"]["ownerState"].text == "deactivated" else { return owned }
    return owned + " · " + adminText("agents.ownership.noLongerMember")
  }
}

enum AdminAgentPeople {
  /// A person's name, or their address made readable when that is all there is.
  static func name(_ raw: String, email: String = "") -> String? {
    let asserted = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if !asserted.isEmpty, !isAddress(asserted) { return asserted }
    let address = (email.isEmpty ? asserted : email).trimmingCharacters(in: .whitespacesAndNewlines)
    let local = address.split(separator: "@", omittingEmptySubsequences: false).dropLast(address.contains("@") ? 1 : 0)
    let plain = local.joined(separator: "@").split(separator: "+", omittingEmptySubsequences: false).first ?? ""
    let words = plain.split { "._-".contains($0) || $0.isWhitespace }
    guard !words.isEmpty else { return nil }
    return words.map { $0.prefix(1).uppercased() + String($0.dropFirst()) }.joined(separator: " ")
  }

  private static func isAddress(_ value: String) -> Bool {
    let parts = value.split(separator: "@", omittingEmptySubsequences: false)
    return parts.count == 2 && !parts.contains { $0.isEmpty } && !value.contains { $0.isWhitespace }
  }
}

/// Whether the computer behind an agent's model answers, in the words of the web's availability label.
struct AdminAgentAvailability: Equatable {
  let label: String
  let repair: Bool

  /// Only an agent that runs on a computer, or a built-in one that may, has something to say.
  static func applies(to agent: AdminAgentRecord) -> Bool {
    runsLocally(agent) || agent.builtIn && (agent.isAssistant || agent.slug == "agent-designer")
  }

  private static func runsLocally(_ agent: AdminAgentRecord) -> Bool {
    ["local/ollama", "executor/chatgpt"].contains(agent.provider) || !agent.localBinding.isEmpty
  }

  init?(_ value: ChatValue, agent: AdminAgentRecord, canRepair: Bool, now: Date = Date()) {
    let inference = value["inference"]
    let reason = value["reason"].text
    guard Self.runsLocally(agent) || inference != .null else { return nil }
    guard reason != "unconfigured" || inference != .null else { return nil }
    let current = chatDate(value["validUntil"].text).map { $0 > now } ?? false
    let state = current ? value["availability"].text : "unknown"
    let named = inference["provider"].text
    let shown: String
    switch (state, reason) {
    case ("offline", "needs_reauthorization"): shown = "reselect"
    case ("offline", "not_shared"): shown = "notShared"
    case ("online", "busy"): shown = "busy"
    case ("online", _): shown = inference["sharedWithTeam"].yes ? "shared" : "online"
    case ("offline", _): shown = "offline"
    default: shown = "unknown"
    }
    if (named.isEmpty ? agent.provider : named) == "executor/chatgpt" {
      switch shown {
      case "reselect": label = adminText("agents.availability.chatgpt.reselect")
      case "notShared", "offline": label = adminText("agents.availability.chatgpt.offline")
      case "unknown": label = adminText("agents.availability.chatgpt.unknown")
      default: label = adminText("agents.availability.chatgpt.online")
      }
      repair = state != "online" && (canRepair || agent.builtIn)
      return
    }
    switch shown {
    case "reselect": label = adminText("agents.availability.reselect")
    case "notShared": label = adminText("agents.availability.notShared")
    case "busy": label = adminText("agents.availability.busy")
    case "shared":
      label = adminText("agents.availability.shared", ["computer": inference["computerLabel"].text])
    case "online": label = adminText("agents.availability.online")
    case "offline": label = adminText("agents.availability.offline")
    default: label = adminText("agents.availability.unknown")
    }
    repair = state != "online" && shown != "notShared" && (canRepair || agent.builtIn)
  }
}
