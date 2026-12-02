import SwiftUI

func chatMessageReference(channelID: String, message: ChatValue) -> String? {
  let root = message["rootMessageId"].text
  let ids = [channelID, message["threadId"].text, root.isEmpty ? message.id : root, message.id]
  guard ids.allSatisfy({ UUID(uuidString: $0) != nil }) else { return nil }
  return ids.joined(separator: "/")
}

/// The cards of one message. The message names which parts of the Nessie catalogue to draw and in
/// which order; each part reads its own data. Display parts are drawn here (`NativeDisplayCard`),
/// parts that change something belong to `NativeInteractiveChatCard`, and anything this build cannot
/// draw is handed to the web conversation while the message's own text stays in place.
struct ChatCards: View {
  @Environment(\.openMessagePresenter) private var openMessage
  let channel: ChatValue
  let api: ChatAPI
  let message: ChatValue
  let navigate: (String) -> Void
  let runChanged: () -> Void

  static func plan(_ message: ChatValue) -> ChatCardCatalogue.Plan {
    ChatCardCatalogue.plan(
      for: message, integrationCount: IntegrationResult.read(message["metadata"]).count)
  }

  private static func draws(_ component: String) -> Bool {
    component == "IntegrationResults" || NativeDisplayCard.handles.contains(component)
      || NativeInteractiveChatCard.handles.contains(component)
  }

  /// Whether the cards say what the message's own text says, so the text is not drawn twice. Only
  /// components this build really draws count: a hand-off to the web keeps the text.
  static func replacesText(_ message: ChatValue) -> Bool {
    plan(message).components.contains { draws($0) && ChatCardCatalogue.replacing.contains($0) }
  }

  var body: some View {
    let plan = Self.plan(message)
    let openInWeb = chatMessageReference(channelID: channel.id, message: message).map { target in
      { openMessage(target) }
    }
    let notice = message["metadata"]["orchestrationNotice"]
    let needsWeb = message["requiresConfirmation"].yes || message["restrictedSources"].yes
      || plan.unknown > 0 || plan.components.contains { !Self.draws($0) }
      || (message["role"].text == "assistant" && notice["kind"].text == "credits_exhausted")
    let card = ChatCardContext(
      api: api, channel: channel, message: message, navigate: navigate, openInWeb: openInWeb)
    VStack(alignment: .leading, spacing: 8) {
      ForEach(plan.components, id: \.self) { component in
        if component == "IntegrationResults" {
          IntegrationResultsCards(channel: channel, message: message, navigate: navigate, openInWeb: openInWeb)
        } else if NativeDisplayCard.handles.contains(component) {
          NativeDisplayCard(card: card, component: component)
        } else if NativeInteractiveChatCard.handles.contains(component) {
          NativeInteractiveChatCard(
            api: api, channel: channel, message: message, component: component, navigate: navigate,
            openInWeb: openInWeb, runChanged: runChanged)
        }
      }
      if let openInWeb, needsWeb { ChatCardLink(title: L("Open conversation"), action: openInWeb) }
    }
  }
}
