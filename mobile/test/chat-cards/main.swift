import Foundation

// Host check of the Nessie chat catalogue (ChatCardCatalogue.swift): which components a message names,
// in which order, and which contributions are well formed enough to draw. Compile with ChatWire.swift.

let channelID = "00000000-0000-4000-8000-000000000001"
let threadID = "00000000-0000-4000-8000-000000000002"
let messageID = "00000000-0000-4000-8000-000000000004"
let otherID = "00000000-0000-4000-8000-000000000005"

func str(_ text: String) -> ChatValue { .string(text) }
func obj(_ fields: [String: ChatValue]) -> ChatValue { .object(fields) }
func uuids(_ count: Int) -> ChatValue {
  .array((0..<count).map { str(String(format: "00000000-0000-4000-8000-%012ld", $0 + 1)) })
}

func node(_ name: String) -> ChatValue {
  obj(["id": str(name), "component": str(name), "source": obj(["@path": str("/source")])])
}

func surface(
  _ names: [String], message: String = messageID, thread: String = threadID, includeRoot: Bool = true,
  futureDelivery: Bool = false
) -> ChatValue {
  let root = obj([
    "id": str("root"), "component": str("Column"), "@catalogId": str(ChatCardCatalogue.basicCatalogID),
    "children": .array(names.map(str)),
  ])
  return obj([
    "version": str("1.0"),
    "createSurface": obj([
      "catalogId": str(ChatCardCatalogue.chatCatalogID), "surfaceId": str("message/" + message),
      "dataModel": obj(["source": obj(["threadId": str(thread), "messageId": str(message)]),
        "delivery": futureDelivery ? obj(["newDay": str("Friday")]) : .null]),
      "components": .array((includeRoot ? [root] : []) + names.map { name in
        guard name == "FutureWidget", futureDelivery else { return node(name) }
        return obj(["id": str(name), "component": str(name),
          "source": obj(["@path": str("/source")]), "delivery": obj(["@path": str("/delivery")])])
      }),
    ]),
  ])
}

func message(
  role: String = "assistant", metadata: [String: ChatValue], wire: ChatValue = .null,
  extra: [String: ChatValue] = [:]
) -> ChatValue {
  var fields: [String: ChatValue] = [
    "id": str(messageID), "threadId": str(threadID), "role": str(role), "metadata": obj(metadata),
    "chatSurface": wire,
  ]
  for (key, value) in extra { fields[key] = value }
  return obj(fields)
}

func plan(_ message: ChatValue, integrations: Int = 0) -> ChatCardCatalogue.Plan {
  ChatCardCatalogue.plan(for: message, integrationCount: integrations)
}

let agentCard = obj(["schemaVersion": .number(1), "cardId": str(otherID)])
let search = obj([
  "schemaVersion": .number(1), "query": str("nessie"), "page": .number(1), "provider": str("web"),
  "results": .array([obj(["title": str("Nessie"), "url": str("https://example.com")])]),
])

// The component names are exactly the web catalogue's.
precondition(Set(ChatCardCatalogue.messageParts.map(\.component)).count == ChatCardCatalogue.messageParts.count)
precondition(ChatCardCatalogue.known.isSuperset(of: ["ConnectComms", "ConnectEmail", "Permissions", "RuleReceipt"]))

// An older server sends no graph: the metadata decides, in the web's order.
precondition(plan(message(metadata: ["agentCard": agentCard, "webSearch": search])).components
  == ["AgentCard", "SearchResults"])
precondition(plan(message(metadata: [:])).components.isEmpty)

// Ticket acknowledgements render natively without handing off the conversation to web.
let started = obj(["schemaVersion": .number(1), "workId": str(otherID), "taskId": str(messageID)])
let acknowledgement = ["ticketWorkStarted": started]
let progress = ["ticketWorkStarted": obj(["schemaVersion": .number(2), "taskId": str(messageID)])]
precondition(plan(message(metadata: progress)).components == ["TicketWorkStarted"])
precondition(plan(message(role: "user", metadata: progress)).components.isEmpty)
let graphlessStarted = plan(message(metadata: acknowledgement))
precondition(graphlessStarted.components == ["TicketWorkStarted"])
precondition(plan(message(metadata: acknowledgement, wire: surface(["TicketWorkStarted"]))) == graphlessStarted)
precondition(plan(message(role: "user", metadata: acknowledgement)).components.isEmpty)
precondition(plan(message(metadata: ["ticketWorkStarted": obj([
  "schemaVersion": .number(1), "workId": str("invalid"), "taskId": str(messageID),
])])).components.isEmpty)
precondition(plan(message(metadata: [:], wire: surface(["TicketWorkStarted"]))) == .init())

// A supplied graph decides the order, and only what the message really carries is drawn.
let both: [String: ChatValue] = ["agentCard": agentCard, "webSearch": search]
precondition(plan(message(metadata: both, wire: surface(["SearchResults", "AgentCard"]))).components
  == ["SearchResults", "AgentCard"])
precondition(plan(message(metadata: ["webSearch": search], wire: surface(["AgentCard", "SearchResults"])))
  .components == ["SearchResults"])

// A name this build lacks is counted, never drawn, and does not hide the known ones.
let future = plan(message(metadata: both, wire: surface(["AgentCard", "Hologram"])))
precondition(future.components == ["AgentCard"] && future.unknown == 1)

let unsupportedMessage = message(metadata: both, wire: surface(["AgentCard", "FutureWidget"], futureDelivery: true))
precondition(plan(unsupportedMessage) == .init(components: ["AgentCard"], unknown: 1))
precondition(plan(message(metadata: [:], wire: surface(["CardTextPresentation"]))) == .init(unknown: 1))
let cardText = ChatCardTextRequest(unsupportedMessage, locale: "en-GB", unsupported: true, generation: "first")
precondition(cardText?.messageID == messageID && cardText?.threadID == threadID)
precondition(ChatCardTextRequest(unsupportedMessage, locale: "en-GB", unsupported: false, generation: "first") == nil)
precondition(ChatCardTextRequest(unsupportedMessage, locale: "en-GB", unsupported: true, generation: "second") != cardText)
precondition(ChatCardTextRequest(unsupportedMessage, locale: "cs", unsupported: true, generation: "first") != cardText)
precondition(ChatCardTextRequest(message(metadata: both, wire: surface(["AgentCard", "FutureWidget"], futureDelivery: true),
  extra: ["editedAt": str("2026-12-02T00:00:00.000Z")]), locale: "en-GB", unsupported: true,
  generation: "first") != cardText)
precondition(ChatCardTextRequest(message(role: "user", metadata: both), locale: "en-GB",
  unsupported: true, generation: "first") == nil)
precondition(ChatCardTextRequest(message(metadata: both, extra: ["restricted": .flag(true)]),
  locale: "en-GB", unsupported: true, generation: "first") == nil)
precondition(ChatCardTextRequest(message(metadata: both, extra: ["deletedAt": str("2026-12-02T00:00:00.000Z")]),
  locale: "en-GB", unsupported: true, generation: "first") == nil)
precondition(ChatCardCatalogue.plan(for: message(metadata: [:]), integrationCount: 0,
  unsupportedIntegration: true).unsupportedIntegration)
precondition(!ChatCardCatalogue.plan(for: unsupportedMessage, integrationCount: 0,
  unsupportedIntegration: true).unsupportedIntegration)
precondition(ChatCardCatalogue.plan(for: message(metadata: [:], wire: surface(["IntegrationResults"])),
  integrationCount: 0, unsupportedIntegration: true).unsupportedIntegration)

// A graph for another message, thread, catalogue, or without its root draws nothing.
precondition(plan(message(metadata: both, wire: surface(["AgentCard"], message: otherID))) == .init())
precondition(plan(message(metadata: both, wire: surface(["AgentCard"], thread: otherID))) == .init())
precondition(plan(message(metadata: both, wire: surface(["AgentCard"], includeRoot: false))) == .init())
precondition(plan(message(metadata: both, wire: surface(["AgentCard", "AgentCard"]))) == .init())
precondition(plan(message(metadata: both, wire: obj(["version": str("2.0")]))) == .init())

// A restricted or deleted message carries no cards.
precondition(plan(message(metadata: both, extra: ["restricted": .flag(true)])) == .init())
precondition(plan(message(metadata: both, extra: ["deletedAt": str("2026-12-02T00:00:00.000Z")])) == .init())

// Malformed contributions draw nothing.
precondition(plan(message(metadata: ["agentCard": obj(["schemaVersion": .number(2), "cardId": str(otherID)])]))
  .components.isEmpty)
precondition(plan(message(metadata: ["agentCard": obj(["schemaVersion": .number(1), "cardId": str("nope")])]))
  .components.isEmpty)
func tickets(_ ids: ChatValue) -> [String] {
  plan(message(metadata: ["taskListPresentation": obj(["schemaVersion": .number(1), "taskIds": ids])])).components
}
precondition(tickets(uuids(1)) == ["Tickets"] && tickets(uuids(200)) == ["Tickets"])
precondition(tickets(uuids(201)).isEmpty && tickets(.array([])).isEmpty)
precondition(tickets(.array([str(otherID), str(otherID)])).isEmpty)
precondition(plan(message(metadata: ["webSearch": obj(["schemaVersion": .number(1), "query": str("q"), "results": .array([])])]))
  .components.isEmpty)

// Role gates, as on the web.
let list = obj(["schemaVersion": .number(1), "kind": str("documents")])
precondition(plan(message(metadata: ["referenceList": list])).components == ["RecordList"])
precondition(plan(message(role: "user", metadata: ["referenceList": list])).components.isEmpty)
let evidence = obj(["selection": obj(["kind": str("search"), "messageId": str(otherID), "url": str("https://example.com")])])
precondition(plan(message(role: "user", metadata: ["investigation": evidence, "authorship": str("person")]))
  .components == ["SelectedEvidence"])
precondition(plan(message(role: "user", metadata: ["investigation": evidence])).components.isEmpty)
precondition(plan(message(role: "assistant", metadata: ["investigation": evidence, "authorship": str("person")]))
  .components.isEmpty)
let event = obj(["kind": str("woken"), "summary": str("Resumed")])
precondition(plan(message(role: "system", metadata: ["ticketWorkEvent": event])).components == ["TicketWorkEvent"])
precondition(plan(message(role: "assistant", metadata: ["ticketWorkEvent": event])).components.isEmpty)

// Card kinds that are components of their own.
func kind(_ card: [String: ChatValue]) -> [String] { plan(message(metadata: ["card": obj(card)])).components }
precondition(kind(["kind": str("comms_connect")]) == ["ConnectComms"])
precondition(kind(["kind": str("email_account_connect")]) == ["ConnectEmail"])
precondition(kind(["kind": str("google_scope_request"), "capabilityId": str("gmail.read")]) == ["Permissions"])
precondition(kind(["kind": str("microsoft_scope_request")]).isEmpty)
precondition(kind(["kind": str("allowed_by_rule"), "headline": str("Sent a reply")]) == ["RuleReceipt"])
precondition(kind(["kind": str("allowed_by_rule")]).isEmpty)
precondition(kind(["kind": str("something_new")]).isEmpty)

// Every other component is reachable from one message, in the web's order.
let uuid = str(otherID)
let everything: [String: ChatValue] = [
  "messageRef": obj(["messageId": uuid]), "uiCards": .array([.null]), "approvalGate": obj(["id": uuid]),
  "voiceCall": obj(["voiceSessionId": uuid, "durationMs": .number(1000), "turnCount": .number(2)]),
  "dashboardEmbeds": .array([obj(["embedId": uuid])]),
  "dashboardPresentation": obj(["schemaVersion": .number(1), "dashboardId": uuid]),
  "taskListPresentation": obj(["schemaVersion": .number(1), "taskIds": uuids(2)]),
  "referenceList": list, "mailSurfaceDoorway": obj(["mode": str("thread")]),
  "appSetupCard": obj(["id": uuid]),
  "runStop": obj(["continuable": .flag(true), "checkpointId": str("c1")]),
  "runRestart": obj(["runId": str("r1")]), "agentCard": agentCard, "outcomeJobId": uuid,
  "specialistTeamRef": obj(["rootAgentId": uuid, "revision": uuid]), "webSearch": search,
  "todoRef": obj(["todoId": uuid]),
  "agentHandoffDoorway": obj(["channelId": uuid, "threadId": uuid, "targetName": str("Jev")]),
  "conversationRef": obj(["threadId": uuid, "channelId": uuid, "agentId": uuid]),
  "researchRunRef": obj(["schemaVersion": .number(1), "runId": uuid]),
  "deepWaterNotice": obj(["kind": str("result"), "runId": uuid]),
  "outboxRequestRef": obj(["requestId": uuid]), "tableRef": obj(["tableId": uuid]),
  "workflowRun": obj(["installationId": uuid, "workflowRunId": uuid, "status": str("failed")]),
  "workflowPreview": obj(["workflowTemplateId": uuid]), "ticketWorkStarted": started,
]
// The specialist may have several conversations. The brief belongs to exactly one.
let handoff = obj(["channelId": str(channelID), "threadId": str(otherID)])
precondition(handoff.handoffPath == "/channels/\(channelID)/threads/\(otherID)")
precondition(obj(["channelId": str(channelID)]).handoffPath == nil)
precondition(obj(["channelId": str(channelID), "threadId": str("../")]).handoffPath == nil)
let drawn = plan(message(metadata: everything), integrations: 1)
precondition(drawn.components == [
  "MessageReference", "Approval", "VoiceCall", "IntegrationResults", "DashboardWidgets", "Dashboard", "Tickets",
  "RecordList", "Mail", "AppSetup", "ContinueRun", "RestartRun", "AgentCard", "Outcome", "Specialists",
  "SearchResults", "Progress", "Handoff", "Conversation", "Research", "ResearchNotice", "Outbox", "Table",
  "WorkflowRun", "WorkflowPreview", "TicketWorkStarted",
])
// The integration results component is drawn only when the message really has results.
precondition(!plan(message(metadata: everything), integrations: 0).components.contains("IntegrationResults"))
precondition(Set(drawn.components).isSubset(of: ChatCardCatalogue.known))

// The text twin of a card is replaced only for components the web replaces.
precondition(ChatCardCatalogue.replacing == [
  "AgentCard", "SearchResults", "Research", "Outbox", "Tickets", "Specialists", "Outcome", "RecordList", "Table",
  "VoiceCall", "TicketWorkStarted",
])
precondition(ChatCardCatalogue.replacing.isSubset(of: ChatCardCatalogue.known))

print("chat catalogue order, unknown names, role gates, malformed contributions and text replacement passed")
