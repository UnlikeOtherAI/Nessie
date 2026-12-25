import NessieUI
import SwiftUI

/// Whether an agent that answers from a person's own computer can be reached, in the web's words.
struct ChatAgentAvailability {
  let agent: ChatValue
  /// A built-in agent's local model is its reader's own choice, read only where the room is theirs alone.
  let privateRoom: Bool

  var isLocal: Bool {
    ["local/ollama", "executor/chatgpt"].contains(agent["provider"].text)
      || !agent["localInferenceBindingId"].text.isEmpty
  }
  var applies: Bool { !agent.id.isEmpty && (isLocal || (agent["systemManaged"].yes && privateRoom)) }

  func offersRepair(_ value: ChatValue, viewer: String) -> Bool {
    (agent["systemManaged"].yes || agent["ownerUserId"].text == viewer)
      && value["availability"].text != "online" && value["reason"].text != "not_shared"
  }

  /// Nil when there is nothing to say: an agent on the organisation's models.
  func line(_ value: ChatValue) -> String? {
    guard isLocal || value["inference"] != .null else { return nil }
    let expires = chatDate(value["validUntil"].text)
    let state = expires.map { $0 > Date() } == true ? value["availability"].text : "unknown"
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
    if state == "online" && value["inference"]["sharedWithTeam"].yes {
      return String(format: L("Runs on %@, shared with your team"), value["inference"]["computerLabel"].text)
    }
    switch state {
    case "online": return L("Local model online")
    case "offline": return L("Local model offline")
    default: return L("Local model availability unknown")
    }
  }
}

/// The availability line under a header, read again while it is on screen.
struct ChatAgentAvailabilityView: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let agent: ChatValue
  let privateRoom: Bool
  /// The reader's own private conversation with the agent, where their plan's use is named.
  var ownsRoom = false
  let navigate: (String) -> Void
  @State private var value: ChatValue?

  var body: some View {
    let reading = ChatAgentAvailability(agent: agent, privateRoom: privateRoom)
    if reading.applies {
      VStack(spacing: NessieSpace.s4) {
        HStack(spacing: NessieSpace.s8) {
          if let value, let line = reading.line(value) {
            Text(line).font(.footnote).foregroundStyle(palette.textMuted)
            if reading.offersRepair(value, viewer: api.userID) {
              NessieLink(L("availability.repair")) { navigate("/admin/agents/" + agent.id) }
            }
          }
        }
        if ownsRoom, let value, value["inference"]["provider"].text == "executor/chatgpt" {
          planUsage(value["inference"])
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

  private func planUsage(_ source: ChatValue) -> some View {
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
