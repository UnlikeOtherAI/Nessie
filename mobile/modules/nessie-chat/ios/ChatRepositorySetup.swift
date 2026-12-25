import SwiftUI

/// `?repositorySetup=` on a project channel: the run sheet for that agent, set to connect a repository.
/// A link picks only an agent the channel already runs; the person still picks the computer and starts it.
struct ChatRepositorySetup: ViewModifier {
  private struct Setup: Identifiable {
    let id: String
    let context: ChatComposerContext
  }

  let api: ChatAPI
  let path: String
  let directory: ChatDirectory?
  let channel: ChatValue?
  let navigate: (String) -> Void
  @State private var presented: Setup?
  @State private var reply: String?

  private var setup: Setup? {
    guard let agentID = ChatPath.repositorySetup(path), let directory, let channel,
      channel["type"].text == "standard", channel["scope"].text == "project",
      !channel["projectId"].text.isEmpty, channel["systemChannelType"].text.isEmpty,
      channel["archivedAt"] == .null, !channel["isGroupDm"].yes
    else { return nil }
    let parts = ChatPath.parts(path)
    let thread = channel["defaultThreadId"].text
    guard !thread.isEmpty, parts.count == 2 || (parts.count == 4 && parts[3] == thread) else { return nil }
    var context = ChatComposerContext(
      channel: channel, thread: thread, root: nil, agents: directory.agents, mentions: directory.mentions)
    context.assistantRoom = directory.assistant["channel"].id == channel.id
    guard context.boundAgents.contains(where: { $0.id == agentID }) else { return nil }
    return Setup(id: agentID, context: context)
  }

  func body(content: Content) -> some View {
    content
      .onChange(of: setup?.id, initial: true) { _, _ in
        if let next = setup { presented = next }
      }
      .sheet(item: $presented, onDismiss: close) { setup in
        ChatComputerRunSheet(
          api: api, context: setup.context, instruction: L("repository.launch"), repositoryAgent: setup.id
        ) { started in
          reply = started.map {
            "/channels/" + setup.context.channel.id + "/threads/" + setup.context.thread + "/replies/" + $0
          }
          presented = nil
        }
      }
  }

  /// The address drops the link's question, so going back does not ask it again.
  private func close() {
    navigate(ChatPath.pathname(path))
    if let reply {
      self.reply = nil
      navigate(reply)
    }
  }
}
