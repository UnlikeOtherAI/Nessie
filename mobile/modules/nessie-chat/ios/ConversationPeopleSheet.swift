import SwiftUI

extension ChatPalette {
  /// The language the person chose for the app, for dates and relative times.
  var contentLocale: Locale { Locale(identifier: values["language"] ?? "en-GB") }
}

/// The header shortcut uses exactly the roster in Details.
struct ConversationPeopleSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  let api: ChatAPI
  let context: ConversationContext
  let navigate: (String) -> Void
  let changed: () -> Void

  var body: some View {
    NavigationStack {
      ChannelInfoPeopleView(
        api: api, channel: context.channel, directory: context.directory, boundAgents: context.boundAgents,
        isRoom: context.isRoom, startAddingPeople: false, agentsFirst: false, navigate: navigate,
        onChannelUpdated: { _ in changed() }, onMembersChanged: { _ in })
        .navigationTitle(L("channel.members")).navigationBarTitleDisplayMode(.inline)
        .toolbar { Button(L("Done")) { dismiss() } }
    }
    .onDisappear(perform: changed)
    .background(NativeChatStatusInkObserver())
  }
}
