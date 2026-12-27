import NessieUI
import SwiftUI

/// Whether an agent that answers from a person's own computer can be reached, in the web's words.
struct ChatAgentAvailability {
  let agent: ChatValue
  /// A built-in agent's local model is its reader's own choice, read only where the room is theirs alone.
  let privateRoom: Bool

  var isLocal: Bool { ChannelsHomeData.runsLocally(agent) }
  var applies: Bool { !agent.id.isEmpty && (isLocal || (agent["systemManaged"].yes && privateRoom)) }

  func offersRepair(_ value: ChatValue, viewer: String) -> Bool {
    (agent["systemManaged"].yes || agent["ownerUserId"].text == viewer)
      && value["availability"].text != "online" && value["reason"].text != "not_shared"
  }

  func state(_ value: ChatValue) -> String {
    guard let expires = chatDate(value["validUntil"].text), expires > Date() else { return "unknown" }
    return value["availability"].text
  }

  /// Nil when there is nothing to say: an agent on the organisation's models.
  func line(_ value: ChatValue) -> String? {
    guard isLocal || value["inference"] != .null else { return nil }
    let state = state(value)
    let named = value["inference"]["provider"].text
    let chatgpt = (named.isEmpty ? agent["provider"].text : named) == "executor/chatgpt"
    let reason = value["reason"].text
    if state == "offline" && reason == "needs_reauthorization" {
      return L(chatgpt ? "ChatGPT needs choosing again" : "Local model needs choosing again")
    }
    if chatgpt {
      switch state {
      case "online": return L("ChatGPT ready")
      case "offline": return L("ChatGPT computer offline")
      default: return L("ChatGPT availability unknown")
      }
    }
    if state == "offline" && reason == "not_shared" { return L("Local model not shared with your team") }
    if state == "online" && reason == "busy" { return L("Local model busy — new messages wait their turn") }
    switch state {
    case "online": return L("Local model online")
    case "offline": return L("Local model offline")
    default: return L("Local model availability unknown")
    }
  }
}

/// One reading per direct room. Only the matching agent's portraits consume it.
struct ChatAgentStatus: Sendable {
  let agentID: String
  let tone: NessieTone
  let label: String

  init?(_ reading: ChatAgentAvailability, value: ChatValue) {
    guard reading.applies, let line = reading.line(value) else { return nil }
    agentID = reading.agent.id
    label = line
    switch reading.state(value) {
    case "online": tone = .success
    case "offline": tone = .danger
    default: tone = .neutral
    }
  }
}

private enum ChatAgentStatusKey: EnvironmentKey {
  static let defaultValue: ChatAgentStatus? = nil
}

extension EnvironmentValues {
  var chatAgentStatus: ChatAgentStatus? {
    get { self[ChatAgentStatusKey.self] }
    set { self[ChatAgentStatusKey.self] = newValue }
  }
}

/// Details and repair belong in the agent sheet.
struct ChatAgentAvailabilityView: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let agent: ChatValue
  let privateRoom: Bool
  let navigate: (String) -> Void
  @State private var value: ChatValue?

  var body: some View {
    let reading = ChatAgentAvailability(agent: agent, privateRoom: privateRoom)
    if reading.applies {
      HStack(spacing: NessieSpace.s8) {
        if let value, let line = reading.line(value) {
          Text(line).font(.footnote).foregroundStyle(palette.textMuted)
          if reading.offersRepair(value, viewer: api.userID) {
            NessieLink(L("availability.repair")) { navigate("/admin/agents/" + agent.id) }
          }
        }
      }
      .frame(maxWidth: .infinity)
      .task(id: [api.owner, agent.id]) {
        while !Task.isCancelled && api.isActive {
          value = try? await api.get("/api/v1/agents/" + agent.id + "/availability")
          do { try await Task.sleep(for: .seconds(30)) } catch { return }
        }
      }
    }
  }
}

struct ChatAgentPlanUsage: View {
  @EnvironmentObject private var palette: ChatPalette
  let source: ChatValue
  let navigate: (String) -> Void

  var body: some View {
    HStack(spacing: NessieSpace.s8) {
      Text(L("planUsage.using")).font(.footnote).foregroundStyle(palette.textMuted)
      if let usage = URL(string: "https://chatgpt.com/settings/usage") {
        Link(L("planUsage.manage"), destination: usage).font(.footnote)
      }
      let computer = source["executorId"].text
      if !computer.isEmpty {
        NessieLink(source["computerLabel"].text) { navigate("/admin/computers/" + computer) }
      }
    }
  }
}
