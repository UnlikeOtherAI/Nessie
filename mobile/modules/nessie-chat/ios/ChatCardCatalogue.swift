import Foundation

extension ChatValue {
  var isUUID: Bool { !text.isEmpty && UUID(uuidString: text) != nil }
  var handoffPath: String? {
    guard self["channelId"].isUUID, self["threadId"].isUUID else { return nil }
    return "/channels/" + self["channelId"].text + "/threads/" + self["threadId"].text
  }
  var isObject: Bool {
    if case .object = self { return true }
    return false
  }
  /// A JSON string or number as display text; any other value is empty.
  var scalarText: String {
    switch self {
    case .string(let text): return text
    case .number(let number):
      return number == number.rounded() && abs(number) < 1e15 ? String(Int64(number)) : String(number)
    default: return ""
    }
  }
}

/// The closed vocabulary of the Nessie chat catalogue (`nessie.works:chat/v1`), mirroring
/// packages/schemas/src/chat-surface-wire.ts and chat-surface.ts. A message names which parts to
/// draw; every part reads its own contribution from the message and the viewer's own endpoints.
enum ChatCardCatalogue {
  static let basicCatalogID = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"
  static let chatCatalogID = "nessie.works:chat/v1"

  /// Message metadata key and the component it projects, in the order the web projects them.
  static let messageParts: [(key: String, component: String)] = [
    ("investigation", "SelectedEvidence"), ("messageRef", "MessageReference"),
    ("approvalGate", "Approval"), ("voiceCall", "VoiceCall"), ("uiCards", "IntegrationResults"),
    ("dashboardEmbeds", "DashboardWidgets"), ("dashboardPresentation", "Dashboard"),
    ("taskListPresentation", "Tickets"), ("referenceList", "RecordList"),
    ("mailSurfaceDoorway", "Mail"), ("appSetupCard", "AppSetup"), ("runStop", "ContinueRun"),
    ("runRestart", "RestartRun"), ("agentCard", "AgentCard"), ("outcomeJobId", "Outcome"),
    ("specialistTeamRef", "Specialists"), ("webSearch", "SearchResults"), ("todoRef", "Progress"),
    ("agentHandoffDoorway", "Handoff"), ("conversationRef", "Conversation"),
    ("researchRunRef", "Research"), ("deepWaterNotice", "ResearchNotice"),
    ("outboxRequestRef", "Outbox"), ("tableRef", "Table"), ("workflowRun", "WorkflowRun"),
    ("workflowPreview", "WorkflowPreview"), ("ticketWorkEvent", "TicketWorkEvent"),
    ("ticketWorkStarted", "TicketWorkStarted"),
  ]
  /// `metadata.card.kind` entries that are components of their own.
  static let cardKinds: [String: String] = [
    "comms_connect": "ConnectComms", "email_account_connect": "ConnectEmail",
    "google_scope_request": "Permissions", "microsoft_scope_request": "Permissions",
    "allowed_by_rule": "RuleReceipt",
  ]
  static let known: Set<String> = Set(messageParts.map(\.component)).union(cardKinds.values)
  /// Components whose authored acknowledgement stays in chat with a link to its card.
  static let webHandoff: Set<String> = []

  /// Components whose drawing replaces the message's own text, because the text is their twin.
  /// The web renderer replaces the text of exactly these (ChatMessageSurface `replacesText`).
  static let replacing: Set<String> = [
    "AgentCard", "SearchResults", "Research", "Outbox", "Tickets", "Specialists", "Outcome", "TicketWorkStarted",
    "RecordList", "Table", "VoiceCall",
  ]

  /// Which components a message names, in drawing order, and how many names this build lacks.
  struct Plan: Equatable {
    var components: [String] = []
    var unknown = 0
    var unsupportedIntegration = false

    var hasWebHandoff: Bool { components.contains { ChatCardCatalogue.webHandoff.contains($0) } }
  }

  static func plan(for message: ChatValue, integrationCount: Int, unsupportedIntegration: Bool = false) -> Plan {
    guard message["restricted"] != .flag(true), message["deletedAt"] == .null else { return Plan() }
    let available = messageComponents(
      message["metadata"], role: message["role"].text, integrationCount: integrationCount)
    let wire = message["chatSurface"]
    // Older servers send no graph: the message's own metadata decides.
    if wire == .null { return Plan(components: available, unsupportedIntegration: unsupportedIntegration) }
    guard let ordered = surfaceOrder(wire, message) else { return Plan() }
    return Plan(
      components: ordered.filter { available.contains($0) },
      unknown: ordered.filter { !known.contains($0) }.count,
      unsupportedIntegration: unsupportedIntegration && ordered.contains("IntegrationResults"))
  }

  /// A supplied graph is flat: one Column of Nessie components that each read `/source`. Reject the
  /// whole graph when an id is missing, duplicated or belongs to another message.
  private static func surfaceOrder(_ wire: ChatValue, _ message: ChatValue) -> [String]? {
    let graph = wire["createSurface"]
    let source = graph["dataModel"]["source"]
    let nodes = graph["components"].items
    guard wire["version"].text == "1.0", graph["catalogId"].text == chatCatalogID,
      graph["surfaceId"].text == "message/" + message.id, source["messageId"].text == message.id,
      source["threadId"].text == message["threadId"].text, nodes.count > 1, nodes.count <= 64,
      Set(nodes.map(\.id)).count == nodes.count,
      let root = nodes.first(where: { $0.id == "root" && $0["component"].text == "Column" }),
      root["@catalogId"].text == basicCatalogID
    else { return nil }
    let order = root["children"].items.map(\.text)
    guard Set(order).count == nodes.count - 1, order.count == nodes.count - 1,
      order.allSatisfy({ name in
        nodes.contains {
          $0.id == name && $0["component"].text == name && $0["source"]["@path"].text == "/source"
        }
      })
    else { return nil }
    return order
  }

  static func messageComponents(_ metadata: ChatValue, role: String, integrationCount: Int) -> [String] {
    guard metadata.isObject else { return [] }
    var result: [String] = []
    for part in messageParts where metadata[part.key] != .null {
      if carries(part.component, metadata, role: role, integrationCount: integrationCount) {
        result.append(part.component)
      }
    }
    if let card = cardComponent(metadata["card"]) { result.append(card) }
    return result
  }

  private static func cardComponent(_ card: ChatValue) -> String? {
    guard card.isObject, let name = cardKinds[card["kind"].text] else { return nil }
    switch card["kind"].text {
    case "google_scope_request", "microsoft_scope_request":
      return card["capabilityId"].text.isEmpty ? nil : name
    case "allowed_by_rule":
      if case .string = card["headline"] { return name }
      return nil
    default: return name
    }
  }

  /// Whether the message really carries what the component reads. A malformed contribution draws
  /// nothing, and leaves the message's text in place.
  static func carries(
    _ name: String, _ metadata: ChatValue, role: String, integrationCount: Int
  ) -> Bool {
    switch name {
    case "IntegrationResults": return integrationCount > 0
    case "DashboardWidgets":
      return metadata["dashboardEmbeds"].items.contains { !$0["embedId"].text.isEmpty }
    case "AgentCard":
      let card = metadata["agentCard"]
      return card["schemaVersion"] == .number(1) && card["cardId"].isUUID
    case "Tickets":
      let list = metadata["taskListPresentation"]
      let ids = list["taskIds"].items
      return list["schemaVersion"] == .number(1) && (1...200).contains(ids.count)
        && ids.allSatisfy(\.isUUID) && Set(ids.map(\.text)).count == ids.count
    case "RecordList":
      let list = metadata["referenceList"]
      return role == "assistant" && list["schemaVersion"] == .number(1)
        && ["documents", "email", "crm"].contains(list["kind"].text)
    case "SelectedEvidence":
      // Only a person's own message can carry a selection.
      guard role == "user", metadata["authorship"].text == "person" else { return false }
      let selection = metadata["investigation"]["selection"]
      switch selection["kind"].text {
      case "search": return !selection["url"].text.isEmpty && selection["messageId"].isUUID
      case "chart": return selection["embedId"].isUUID && !selection["period"].scalarText.isEmpty
      default: return false
      }
    case "Specialists":
      let reference = metadata["specialistTeamRef"]
      return reference["rootAgentId"].isUUID && reference["revision"].isUUID
    case "SearchResults":
      let card = metadata["webSearch"]
      return card["schemaVersion"] == .number(1) && !card["query"].text.isEmpty
        && !card["results"].items.isEmpty
    case "Research":
      let reference = metadata["researchRunRef"]
      return reference["schemaVersion"] == .number(1) && reference["runId"].isUUID
    case "Outbox": return metadata["outboxRequestRef"]["requestId"].isUUID
    case "Outcome": return UUID(uuidString: metadata["outcomeJobId"].text) != nil
    case "VoiceCall": return metadata["voiceCall"]["voiceSessionId"].isUUID
    case "MessageReference": return metadata["messageRef"]["messageId"].isUUID
    case "Approval": return metadata["approvalGate"].isObject
    case "Dashboard":
      let reference = metadata["dashboardPresentation"]
      return reference["schemaVersion"] == .number(1) && reference["dashboardId"].isUUID
    case "Mail": return metadata["mailSurfaceDoorway"].isObject
    case "AppSetup": return metadata["appSetupCard"].isObject
    case "ContinueRun":
      let stop = metadata["runStop"]
      return stop["continuable"].yes && !stop["checkpointId"].text.isEmpty
    case "RestartRun": return metadata["runRestart"].isObject
    case "Progress": return metadata["todoRef"]["todoId"].isUUID
    case "Handoff":
      let doorway = metadata["agentHandoffDoorway"]
      return doorway.handoffPath != nil && !doorway["targetName"].text.isEmpty
    case "Conversation":
      let reference = metadata["conversationRef"]
      return reference["threadId"].isUUID && reference["channelId"].isUUID && reference["agentId"].isUUID
    case "ResearchNotice":
      let notice = metadata["deepWaterNotice"]
      return ["result", "blocked", "failed"].contains(notice["kind"].text) && notice["runId"].isUUID
    case "Table": return metadata["tableRef"]["tableId"].isUUID
    case "WorkflowRun":
      let run = metadata["workflowRun"]
      return run["installationId"].isUUID && run["workflowRunId"].isUUID && !run["status"].text.isEmpty
    case "WorkflowPreview": return metadata["workflowPreview"]["workflowTemplateId"].isUUID
    case "TicketWorkEvent": return role == "system" && metadata["ticketWorkEvent"].isObject
    case "TicketWorkStarted":
      guard role == "assistant", case .object(let started) = metadata["ticketWorkStarted"],
        Set(started.keys) == ["schemaVersion", "workId", "taskId"] else { return false }
      let reference = metadata["ticketWorkStarted"]
      return reference["schemaVersion"] == .number(1) && reference["workId"].isUUID && reference["taskId"].isUUID
    default: return false
    }
  }
}

struct ChatCardTextRequest: Hashable {
  let threadID: String
  let messageID: String
  let locale: String
  let generation: String
  private let revision: [ChatValue]

  init?(_ message: ChatValue, locale: String, unsupported: Bool, generation: String) {
    guard unsupported, message["role"].text == "assistant", message["restricted"] != .flag(true),
      message["deletedAt"] == .null, message["id"].isUUID, message["threadId"].isUUID
    else { return nil }
    threadID = message["threadId"].text
    messageID = message.id
    self.locale = locale
    self.generation = generation
    revision = ["createdAt", "editedAt", "content", "chatSurface", "metadata"].map { message[$0] }
  }
}
