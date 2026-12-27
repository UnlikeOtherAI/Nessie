import Foundation

/// Something a step can be made from: an agent, a tool, a kind of trigger, a kind of question.
struct AutoStepSource: Identifiable {
  let id: String
  let type: String
  let label: String
  var detail: String?
  var meta: String?
  var config = ChatValue.object([:])
  /// What the step is called when that is not the source's own name.
  var name: String?
}

/// One group of the Add step sheet.
struct AutoStepGroup: Identifiable {
  let id: String
  let label: String
  var empty: String?
  let sources: [AutoStepSource]
}

/// What the steps of a workflow are made from (`node-sources.ts`, `useWorkflowDesignerState.ts`).
@MainActor final class AutoDesignerSources: ObservableObject {
  private static let toolNames: Set = [
    "change_detect", "message_send", "state_get", "state_put", "web_fetch", "web_search"
  ]

  @Published private(set) var agents: [AutoStepSource] = []
  @Published private(set) var tools: [AutoStepSource] = []
  @Published private(set) var channels: [ChatValue] = []
  @Published private(set) var channelsRead = false

  /// The rooms a Message Send step can post to when a person runs the workflow (`message-channels.ts`): the
  /// person is in the room, the room takes everyone's messages and it is not a system room.
  var postableChannels: [ChatValue] {
    channels.filter { room in
      room["viewerCanPost"].yes && !room["adminOnlyPosting"].yes && room["systemChannelType"].text.isEmpty
    }
  }

  func load(_ session: AdminSession) async {
    async let people = try? session.get("/api/v1/agents")
    async let kit = try? session.get("/api/v1/integrations/tools")
    async let rooms = try? session.get("/api/v1/messaging/channels")
    if let rows = await people?.items { agents = Self.agents(rows) }
    if let rows = await kit?.items { tools = Self.tools(rows) }
    if let rows = await rooms?.items {
      channels = rows
      channelsRead = true
    }
  }

  private static func sorted(_ sources: [AutoStepSource]) -> [AutoStepSource] {
    sources.sorted { $0.label.localizedCompare($1.label) == .orderedAscending }
  }

  private static func agents(_ rows: [ChatValue]) -> [AutoStepSource] {
    let top = rows.filter { $0["parentAgentId"].text.isEmpty && $0["agentKind"].text != "personal_assistant" }
    return sorted(top.map { row in
      let name = row["name"].text.trimmingCharacters(in: .whitespacesAndNewlines)
      let role = Auto.filled(row["role"].text)
      return AutoStepSource(
        id: row.id, type: "agent", label: name.isEmpty ? adminText("workflows.untitledAgent") : row["name"].text,
        detail: role, meta: role, config: .object(["agentId": .string(row.id)]))
    })
  }

  private static func tools(_ rows: [ChatValue]) -> [AutoStepSource] {
    sorted(rows.filter { toolNames.contains($0.id) }.map { row in
      let label = Auto.filled(row["label"].text) ?? adminText("workflows.untitledTool")
      let restricted = row["safe"] == .flag(false)
      return AutoStepSource(
        id: row.id, type: "tool", label: label,
        detail: Auto.joined([row["description"].text, restricted ? adminText("workflows.restricted") : nil]),
        meta: restricted ? "restricted" : "safe", config: .object(["toolName": .string(row.id)]))
    })
  }

  private var triggers: [AutoStepSource] {
    AutoStepGraph.triggerTypes.map { type in
      let word = AutoStepGraph.triggerWord(type)
      return AutoStepSource(
        id: type, type: "trigger", label: word, meta: word, config: .object(["type": .string(type)]))
    }
  }

  private var transforms: [AutoStepSource] {
    let detail = adminText("workflows.transformMeta")
    return [AutoStepSource(
      id: "transform", type: "transform", label: adminText("workflows.transform"), detail: detail, meta: detail)]
  }

  /// The three kinds of question, each a card already set up for it.
  private var questions: [AutoStepSource] {
    AutoClassifier.kinds.map { kind in
      let word = AutoClassifier.kindWord(kind)
      return AutoStepSource(
        id: "classify", type: "classifier", label: word,
        detail: Auto.word(Auto.adminKey("workflows.classify.kindHelp." + kind), or: kind),
        config: AutoClassifier.preset(kind),
        name: Auto.word(Auto.adminKey("workflows.classify.defaultLabel." + kind), or: word))
    }
  }

  var groups: [AutoStepGroup] {
    [
      AutoStepGroup(id: "trigger", label: adminText("workflows.triggers"), sources: triggers),
      AutoStepGroup(
        id: "tools", label: adminText("workflows.tools"), empty: adminText("workflows.noTools"), sources: tools),
      AutoStepGroup(id: "transform", label: adminText("workflows.transform"), sources: transforms),
      AutoStepGroup(id: "classifier", label: adminText("workflows.classifier"), sources: questions),
      AutoStepGroup(
        id: "agents", label: adminText("workflows.agents"), empty: adminText("workflows.noAgents"), sources: agents)
    ]
  }

  /// What a step can be switched to. A classifier's answer type is a setting of it, not another step.
  func options(_ type: String) -> [AutoStepSource] {
    switch type {
    case "agent": return agents
    case "tool": return tools
    case "trigger": return triggers
    case "transform": return transforms
    default: return []
    }
  }

  /// The agent's or tool's own name, for a step that was named for what it does.
  func name(_ step: AutoStep) -> String? {
    guard step.type == "agent" || step.type == "tool" else { return nil }
    return options(step.type).first { $0.id == step.source }?.label
  }

  static func word(_ type: String) -> String {
    Auto.word(Auto.adminKey("workflows." + type), or: type)
  }
}
