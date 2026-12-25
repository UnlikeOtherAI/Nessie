import SwiftUI

/// Who a message reaches while an agent works for this person (docs/standards/tech-and-run-budgets.md → "A
/// message reaches a working run"). Every rule is structural: which room, which exchange, whose run.
struct ChatSteeringReach: Equatable {
  let agent: String
  /// The run answering this exchange takes the message at its next step; otherwise after it finishes.
  let nextStep: Bool
  /// The reply thread a run that answers elsewhere is in; empty for the main chat.
  var runRoot = ""

  static func of(
    runs: [ChatLiveRun], root: String, oneOnOne: String?, userID: String
  ) -> ChatSteeringReach? {
    let mine = runs.filter { !userID.isEmpty && $0.requester == userID }
    if !root.isEmpty || oneOnOne != nil, let here = mine.first(where: { $0.root == root }) {
      return ChatSteeringReach(agent: here.agent, nextStep: true)
    }
    guard let oneOnOne, let elsewhere = mine.first(where: { $0.agent == oneOnOne }) else { return nil }
    return ChatSteeringReach(agent: oneOnOne, nextStep: false, runRoot: elsewhere.root)
  }
}

extension ChatConversation {
  var steeringReach: ChatSteeringReach? {
    // A one-on-one room: this person and one agent. An external agent's room is proxied and never steered.
    let alone = channel["type"].text == "dm" && !channel["isGroupDm"].yes
      && channel["systemChannelType"].text != "external_agent"
    return ChatSteeringReach.of(
      runs: live.runs, root: root ?? "", oneOnOne: alone ? directAgentID : nil, userID: api.userID)
  }

  private var steeringThread: String {
    guard let reach = steeringReach, !reach.nextStep, root == nil else { return "" }
    return reach.runRoot
  }

  private func steeringName(_ agent: String) -> String { thoughtIdentity("", agent).name }

  var steeringPlaceholder: String? {
    guard let reach = steeringReach, steeringThread.isEmpty else { return nil }
    return String(
      format: L(reach.nextStep
        ? "Message %@ — it reads this at its next step" : "Message %@ — it will see this after it finishes"),
      steeringName(reach.agent))
  }

  /// The quiet line under this person's newest message while the working agent has not marked it with 👀.
  func steeringLine(under message: ChatValue) -> String? {
    guard let reach = steeringReach,
      let newest = displayRows.last(where: { $0["deletedAt"] == .null }), newest.id == message.id,
      newest["role"].text == "user", newest["userId"].text == api.userID,
      !newest["reactions"].items.contains(where: { $0["emoji"].text == "👀" && $0["agentId"].text == reach.agent })
    else { return nil }
    return String(
      format: L(reach.nextStep ? "%@ reads this at its next step" : "%@ will see this after it finishes"),
      steeringName(reach.agent))
  }

  /// Shown in the main chat while the run answers in a thread, with the way into it.
  @ViewBuilder var steeringThreadRow: some View {
    if !steeringThread.isEmpty, let reach = steeringReach {
      HStack(spacing: 6) {
        Text(String(format: L("%@ is answering in a thread"), steeringName(reach.agent)))
          .foregroundStyle(palette.textMuted)
        Button(L("Open thread")) {
          ChatComposerArrival.expect(steeringThread)
          navigate(roomPath + "/replies/" + steeringThread)
        }
          .fontWeight(.semibold).tint(palette.link)
        Spacer(minLength: 0)
      }.font(.caption).padding(.horizontal, 16).padding(.top, 4)
    }
  }
}
