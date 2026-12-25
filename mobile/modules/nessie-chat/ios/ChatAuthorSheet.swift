import NessieUI
import SwiftUI

/// Who wrote a message, with what is known about them and a way to talk to them.
struct ChatAuthorSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  let api: ChatAPI
  let identity: ChatIdentity
  let channel: ChatValue
  let thread: String
  let agents: [ChatValue]
  let mentions: ChatMentions
  let message: () -> Void
  let openAgent: (String) -> Void
  let openRoom: (String) -> Void
  let navigate: (String) -> Void
  @State private var person = ChatValue.null
  @State private var presence = ""
  @State private var agent = ChatValue.null
  @State private var draft = ""
  @State private var key = UUID().uuidString
  @State private var sending = false
  @State private var refusal: String?

  private var isAgent: Bool { identity.isAgent && !identity.webhook && UUID(uuidString: identity.agentID) != nil }

  /// The web opens an agent's panel on what was said here; with no conversation there is only who it is.
  private var showsFeed: Bool { isAgent && !thread.isEmpty }

  var body: some View {
    NavigationStack {
      Group {
        if identity.assistantPresence {
          participant
        } else if showsFeed {
          agentPanel
        } else {
          profile
        }
      }
      .background(palette.surface).toolbar { Button(L("Done")) { dismiss() } }
      .navigationTitle(identity.assistantPresence
        ? String(format: L("agentInfo.participantTitle"), identity.name) : showsFeed ? identity.name : "")
      .navigationBarTitleDisplayMode(.inline)
      .task { await load() }
    }.tint(palette.link).presentationDetents(showsFeed ? [.large] : [.medium, .large])
  }

  private var profile: some View {
    ScrollView {
      VStack(spacing: NessieSpace.s12) {
        ChatAuthorAvatar(api: api, identity: identity, size: 96)
        Text(identity.name).font(.title3.bold()).foregroundStyle(palette.text)
        if identity.webhook {
          Text(L("webhook")).font(.caption.weight(.semibold)).foregroundStyle(palette.textMuted)
        } else if isAgent {
          agentFacts
        } else {
          personFacts
        }
        doorways
      }.padding(.top, NessieSpace.s24).frame(maxWidth: .infinity).nessiePageMargin()
    }
  }

  /// Somebody's assistant standing in the room: that it is there, and nothing of its owner's.
  private var participant: some View {
    ScrollView {
      VStack(spacing: NessieSpace.s12) {
        ChatAuthorAvatar(api: api, identity: identity, size: 96)
        Text(identity.name).font(.title3.bold()).foregroundStyle(palette.text)
        Text(L("Personal Assistant")).font(.subheadline).foregroundStyle(palette.textMuted)
        Text(L("agentInfo.assistantPrivate")).font(.subheadline).foregroundStyle(palette.textMuted)
          .multilineTextAlignment(.center)
      }.padding(.top, NessieSpace.s24).frame(maxWidth: .infinity).nessiePageMargin()
    }
  }

  private var agentPanel: some View {
    VStack(spacing: NessieSpace.s0) {
      VStack(alignment: .leading, spacing: NessieSpace.s6) {
        HStack(alignment: .top, spacing: NessieSpace.s12) {
          ChatAuthorAvatar(api: api, identity: identity, size: 44)
          VStack(alignment: .leading, spacing: NessieSpace.s4) { agentFacts }
        }
        NessieButtonRow { agentDoorways }
      }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, NessieSpace.s8).nessiePageMargin()
      Divider()
      ScrollView {
        ChatConversation(
          api: api, channel: channel, thread: thread, root: nil, agents: agents, mentions: mentions,
          navigate: { dismiss(); navigate($0) }, inline: true
        )
        .environment(\.chatSurfaceCopy, ChatSurfaceCopy(
          emptyConversation: AnyView(EmptyView()),
          agentFeed: ChatAgentFeed(id: identity.agentID, name: identity.name)))
      }.defaultScrollAnchor(.bottom)
      if channel["viewerCanPost"] != .flag(false) { composer.padding(.vertical, NessieSpace.s8).nessiePageMargin() }
    }
  }

  @ViewBuilder private var agentDoorways: some View {
    NessieButton(L("Open conversation"), variant: .primary, size: .compact) {
      dismiss()
      openAgent(identity.agentID)
    }
    NessieButton(L("agentInfo.openActivity"), size: .compact) {
      dismiss()
      navigate("/admin/agents/" + identity.agentID)
    }
  }

  @ViewBuilder private var personFacts: some View {
    if !presence.isEmpty { Text(presence).font(.footnote).foregroundStyle(palette.textMuted) }
    let email = person["email"].text
    if !email.isEmpty { Text(email).font(.subheadline).foregroundStyle(palette.textMuted) }
    let status = person["activeStatus"]
    if status["activeNow"].yes {
      Text([status["emoji"].text, status["label"].text].filter { !$0.isEmpty }.joined(separator: " "))
        .font(.subheadline).foregroundStyle(palette.text)
    }
  }

  @ViewBuilder private var agentFacts: some View {
    let role = agent["role"].text.isEmpty ? identity.role : agent["role"].text
    Text(role.isEmpty ? L("agent") : role).font(.subheadline).foregroundStyle(palette.textMuted)
    if agent != .null {
      HStack(spacing: NessieSpace.s8) {
        Circle().fill(agentStatusColor(agent["status"].text, palette)).frame(width: 10, height: 10)
          .accessibilityHidden(true)
        Text(agentStatusWords(agent["status"].text)).font(.subheadline).foregroundStyle(palette.text)
      }
      Text(agentOwnership(agent, viewerID: api.userID)).font(.footnote).foregroundStyle(palette.textMuted)
      ChatAgentAvailabilityView(
        api: api, agent: agent, privateRoom: channel["type"].text == "dm" && !channel["isGroupDm"].yes,
        navigate: { dismiss(); navigate($0) })
      if let model = modelLine { Text(model).font(.footnote).foregroundStyle(palette.textMuted) }
      let prompt = agent["systemPrompt"].text
      if !prompt.isEmpty {
        Text(prompt).font(.footnote).foregroundStyle(palette.textMuted).lineLimit(3)
      }
    }
  }

  private var modelLine: String? {
    let tier = agent["modelTier"].text
    if ["low", "medium", "high", "xhigh", "max", "ultra"].contains(tier) {
      let level = L("modelTier." + tier)
      let thinking = agent["thinking"].text
      return ["quick", "deep"].contains(thinking) ? String(format: L("modelTier." + thinking), level) : level
    }
    let parts = [agent["provider"].text, agent["model"].text].filter { !$0.isEmpty }
    return parts.isEmpty ? nil : parts.joined(separator: " / ")
  }

  @ViewBuilder private var doorways: some View {
    if !identity.userID.isEmpty, identity.userID != api.userID {
      NessieButton(L("Message"), variant: .primary) {
        dismiss()
        message()
      }
    } else if isAgent {
      agentDoorways
    } else if let room = identity.channelIDs.first {
      NessieButton(L("Open conversation"), variant: .primary) {
        dismiss()
        openRoom(room)
      }
    }
  }

  /// Sends into this conversation with the agent named, so that it answers.
  @ViewBuilder private var composer: some View {
    if let refusal { NessieNotice(refusal, tone: .danger, onDismiss: { self.refusal = nil }) }
    NessieComposer(
      text: $draft,
      placeholder: String(format: L("agentInfo.message"), identity.name, channel["label"].text),
      isBusy: sending, onSend: send)
  }

  private func send() {
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.isEmpty, !sending else { return }
    guard ChatSecretScan.detect(text).isEmpty else {
      refusal = L("That looks like it contains a password or key. Remove it, then send again.")
      return
    }
    let name = identity.name
    let body: [String: Any] = [
      "content": text.localizedCaseInsensitiveContains("@" + name) ? text : "@" + name + " " + text,
      "clientMessageId": key,
      "agentMentions": [["type": "agent", "agentId": identity.agentID]]
    ]
    sending = true
    Task {
      defer { sending = false }
      do {
        _ = try await api.get("/api/v1/messaging/threads/" + thread + "/messages", "POST", body)
        draft = ""
        key = UUID().uuidString
      } catch {
        refusal = L("composer.couldNotSend")
      }
    }
  }

  private func load() async {
    if identity.assistantPresence { return }
    if isAgent {
      agent = (try? await api.get("/api/v1/agents/" + identity.agentID)) ?? .null
      return
    }
    guard !identity.userID.isEmpty, !identity.webhook else { return }
    if let list = try? await api.get("/api/v1/identity/users") {
      person = list.items.first { $0.id == identity.userID } ?? .null
    }
    if let list = try? await api.get("/api/v1/identity/presence") {
      let state = list["users"].items.first { $0["userId"].text == identity.userID }?["state"].text
      switch state {
      case "online": presence = L("Online")
      case "away": presence = L("Away")
      case "offline": presence = L("Offline")
      default: presence = ""
      }
    }
  }
}
