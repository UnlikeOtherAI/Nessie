import SwiftUI

/// The words a message shows: its content, or a server failure notice in the viewer's language.
func chatMessageText(_ message: ChatValue) -> String {
  ChatAgentFailureNotice.text(message, localize: L) ?? message["content"].text
}

func chatMessageReference(channelID: String, message: ChatValue) -> String? {
  let root = message["rootMessageId"].text
  let ids = [channelID, message["threadId"].text, root.isEmpty ? message.id : root, message.id]
  guard ids.allSatisfy({ UUID(uuidString: $0) != nil }) else { return nil }
  return ids.joined(separator: "/")
}

/// The cards of one message. The message names which parts of the Nessie catalogue to draw and in
/// which order; each part reads its own data. Display parts are drawn here (`NativeDisplayCard`),
/// parts that change something belong to `NativeInteractiveChatCard`. An unsupported card keeps a
/// doorway to its message in the web conversation.
struct ChatCards: View {
  @Environment(\.openMessagePresenter) private var openMessage
  let channel: ChatValue
  let api: ChatAPI
  let message: ChatValue
  let plan: ChatCardCatalogue.Plan
  let navigate: (String) -> Void
  let runChanged: () -> Void
  var activityOnly = false

  static func plan(_ message: ChatValue) -> ChatCardCatalogue.Plan {
    let integration = IntegrationResult.inspect(message["metadata"])
    return ChatCardCatalogue.plan(for: message, integrationCount: integration.results.count,
      unsupportedIntegration: integration.unsupported)
  }

  private static func draws(_ component: String) -> Bool {
    component == "IntegrationResults" || NativeDisplayCard.handles.contains(component)
      || NativeInteractiveChatCard.handles.contains(component)
  }

  /// Whether the cards say what the message's own text says, so the text is not drawn twice. Only
  /// components this build really draws count: a hand-off to the web keeps the text.
  static func replacesText(_ plan: ChatCardCatalogue.Plan) -> Bool {
    plan.components.contains { draws($0) && ChatCardCatalogue.replacing.contains($0) }
  }

  static func needsTextVersion(_ plan: ChatCardCatalogue.Plan) -> Bool {
    plan.unknown > 0 || plan.components.contains {
      !ChatCardCatalogue.webHandoff.contains($0) && !Self.draws($0)
    } || plan.unsupportedIntegration
  }

  var body: some View {
    let openInWeb = chatMessageReference(channelID: channel.id, message: message).map { target in
      { openMessage(target) }
    }
    let notice = message["metadata"]["orchestrationNotice"]
    let needsWeb = message["requiresConfirmation"].yes || message["restrictedSources"].yes
      || plan.hasWebHandoff || Self.needsTextVersion(plan)
      || (message["role"].text == "assistant" && notice["kind"].text == "credits_exhausted")
    let card = ChatCardContext(
      api: api, channel: channel, message: message, navigate: navigate, openInWeb: openInWeb)
    VStack(alignment: .leading, spacing: 8) {
      ForEach(plan.components, id: \.self) { component in
        if component == "IntegrationResults" {
          IntegrationResultsCards(channel: channel, message: message, navigate: navigate, openInWeb: openInWeb)
        } else if NativeDisplayCard.handles.contains(component) {
          NativeDisplayCard(card: card, component: component)
        } else if NativeInteractiveChatCard.handles.contains(component)
          && !(activityOnly && (component == "ContinueRun" || component == "RestartRun")) {
          NativeInteractiveChatCard(
            api: api, channel: channel, message: message, component: component, navigate: navigate,
            openInWeb: openInWeb, runChanged: runChanged)
        }
      }
      if let openInWeb, needsWeb { ChatCardLink(title: L("Open conversation"), action: openInWeb) }
    }
  }
}

struct ChatMessageProse: View {
  private struct TextLoad: Equatable {
    let request: ChatCardTextRequest?
    let recheck: Int
  }

  @EnvironmentObject private var palette: ChatPalette
  let message: ChatValue
  let plan: ChatCardCatalogue.Plan
  let api: ChatAPI
  let store: ChatTranscriptStore
  let recheck: Int
  let mentions: ChatMentions
  let openMention: (String) -> Void
  var openAgentMention: ((String) -> Void)? = nil
  @State private var result: (request: ChatCardTextRequest, text: String)?

  var body: some View {
    let assistant = message["role"].text == "assistant"
    let original = chatMessageText(message)
    let unsupported = ChatCards.needsTextVersion(plan)
    let request = ChatCardTextRequest(message, locale: palette.values["language"] ?? "en-GB",
      unsupported: unsupported, generation: api.generation)
    let active = api.isActive && store.fresh ? request : nil
    Group {
      if let active, let result, result.request == active {
        Text(verbatim: result.text)
          .foregroundStyle(palette.text)
          .frame(maxWidth: .infinity, alignment: .leading)
          .fixedSize(horizontal: false, vertical: true)
          .textSelection(.enabled)
      } else if !ChatCards.replacesText(plan) && !original.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        ChatMarkdown(
          text: original, mentions: mentions, message: message, openMention: openMention,
          openAgentMention: openAgentMention)
      } else if request != nil {
        Text(L("This card is unavailable.")).foregroundStyle(palette.textMuted)
      }
    }
    .padding(.leading, assistant && !palette.bubbles ? 8 : 0)
    .overlay(alignment: .leading) {
      if assistant && !palette.bubbles { Rectangle().fill(palette.contentAccent).frame(width: 2) }
    }
    .task(id: TextLoad(request: active, recheck: recheck)) {
      guard let active, result?.request != active, let text = await store.cardText(active),
        !Task.isCancelled, api.isActive else { return }
      result = (active, text)
    }
  }
}
