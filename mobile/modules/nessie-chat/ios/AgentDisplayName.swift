import Foundation

/// A built-in agent's name and role in the reader's language, from the same words and rules as the web's
/// `agent-display-name.ts`. A name a person gave is never changed. The same rules live in AgentDisplayName.kt.
///
/// Every agent record is relabelled once, as it is read, so lists, headers, panels, pickers, mentions and quick
/// looks say the same thing. What is written after an `@` stays the agent's own name, kept as `mentionName`.
enum AgentDisplayName {
  private static let blueprints = [
    "app-release-agent": "appReleaseAgent", "agent-designer": "agentDesigner",
    "dashboard-designer": "dashboardDesigner", "delivery-manager": "deliveryManager", "cfo": "cfo",
  ]

  /// The answer of a read, with the agent records in it renamed. Other answers are returned as they are.
  static func relabelled(_ response: ChatValue, path: String) -> ChatValue {
    let route = path.split(separator: "?", maxSplits: 1).first.map(String.init) ?? path
    guard case .object(var envelope) = response, let data = envelope["data"] else { return response }
    if route == "/api/v1/agents", case .array(let rows) = data {
      envelope["data"] = .array(rows.map(record))
    } else if route.hasPrefix("/api/v1/agents/"), UUID(uuidString: String(route.dropFirst(15))) != nil {
      envelope["data"] = record(data)
    } else if route.hasPrefix("/api/v1/messaging/personal-assistant"), case .object(var found) = data,
      let agent = found["agent"] {
      found["agent"] = record(agent)
      envelope["data"] = .object(found)
    } else {
      return response
    }
    return .object(envelope)
  }

  private static func record(_ agent: ChatValue) -> ChatValue {
    let blueprint = agent["systemManaged"].yes ? blueprints[agent["systemSlug"].text] : nil
    let kind = blueprint ?? (agent["agentKind"].text == "personal_assistant" ? "personalAssistant" : nil)
    guard case .object(var fields) = agent, let kind else { return agent }
    if agent["mentionName"].text.isEmpty { fields["mentionName"] = .string(agent["name"].text) }
    fields["name"] = .string(L("agent.blueprint." + kind))
    fields["role"] = .string(L("agent.role." + kind))
    return .object(fields)
  }
}

extension AgentDisplayName {
  /// A family calls its assistant Nessie, whatever its row is named (`assistant-name.ts`); a work team shows the
  /// stored name and gets the record back as it is. What is written after an `@` is not touched. The same rule is
  /// on Android, in `AgentDisplayName.kt`.
  static func inConversation(_ agent: ChatValue, family: Bool) -> ChatValue {
    guard family, agent["agentKind"].text == "personal_assistant" || agent["personalAssistant"].yes,
      case .object(var fields) = agent
    else { return agent }
    fields["displayName"] = .string(L("Nessie"))
    return .object(fields)
  }
}

/// Who an agent is for, in the one word every list of agents shows.
func agentScopeBadge(_ agent: ChatValue) -> String {
  if agent["systemManaged"].yes && agent["agentKind"].text != "personal_assistant" { return L("Global") }
  return L(agent["visibility"].text == "private" ? "Private" : "Shared")
}

/// Who manages an agent, in the words and rules of the web's `agentOwnershipLabel`.
func agentOwnership(_ agent: ChatValue, viewerID: String?) -> String {
  if agent["systemManaged"].yes { return L("agent.ownership.providedByNessie") }
  let owner = agent["ownerUserId"].text
  let personal = agent["agentKind"].text == "personal_assistant"
  guard !personal, agent["visibility"].text == "private" || !owner.isEmpty else {
    return L("agent.ownership.teamOwned")
  }
  if let viewerID, !viewerID.isEmpty, owner == viewerID { return L("agent.ownership.ownedByYou") }
  let name = memberName(agent["owner"]["displayName"].text) ?? L("agent.ownership.anotherMember")
  return L("agent.ownership.ownedByNamed").replacingOccurrences(of: "{{name}}", with: name)
}

/// A person's name, or their address made readable when that is all there is (`memberDisplayName`).
private func memberName(_ raw: String) -> String? {
  let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
  guard !name.isEmpty else { return nil }
  let parts = name.split(separator: "@", omittingEmptySubsequences: false)
  if parts.count != 2 || parts.contains(where: { $0.isEmpty }) || name.contains(where: \.isWhitespace) { return name }
  let local = parts[0].split(separator: "+", omittingEmptySubsequences: false).first ?? ""
  let words = local.split(whereSeparator: { "._-".contains($0) || $0.isWhitespace })
  return words.isEmpty ? nil : words.map { $0.prefix(1).uppercased() + String($0.dropFirst()) }.joined(separator: " ")
}

/// An agent's live status in words, the same wherever an agent is looked at.
func agentStatusWords(_ status: String) -> String {
  switch status {
  case "error": return L("Failed")
  case "executing": return L("Running")
  case "thinking": return L("Thinking…")
  case "waiting_approval", "waiting_input": return L("Waiting for an answer")
  case "offline": return L("Offline")
  default: return L("Idle")
  }
}
