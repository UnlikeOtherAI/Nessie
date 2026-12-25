import SwiftUI

/// Research with DeepWater from the message box: the question typed so far, asked in this conversation.
@MainActor struct ChatResearchSheet: View {
  let model: ChatComposerModel
  let context: ChatComposerContext
  let topic: String
  let navigate: (String) -> Void
  let close: () -> Void

  var body: some View {
    ChatResearchNewSheet(
      api: model.api,
      origin: ResearchOrigin(channel: context.channel.id, thread: context.thread, root: context.root ?? ""),
      topic: topic, navigate: navigate, close: close
    )
    .presentationDetents([.large])
  }
}
