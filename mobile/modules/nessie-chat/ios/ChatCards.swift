import SwiftUI

/// The words a message shows: its content, or a server failure notice in the viewer's language.
func chatMessageText(_ message: ChatValue) -> String {
  // The server writes a missed call in English and marks it; the marker is what says to translate it.
  if message["role"].text == "assistant" && message["metadata"]["kind"].text == "call_missed" {
    return L("incomingCall.missed")
  }
  return ChatAgentFailureNotice.text(message, localize: L) ?? ChatRunNotice.text(message) ?? message["content"].text
}

/// The last message of a conversation as a list row says it: a server notice in the reader's language.
func chatLastMessageLine(_ row: ChatValue) -> String {
  let notice = row["lastMessageNotice"]
  guard notice != .null else { return row["lastMessagePreview"].text }
  let key = notice["version"] == .null ? "agentFailureNotice" : "agentPresentationNotice"
  return chatMessageText(.object([
    "role": .string("assistant"), "content": .string(row["lastMessagePreview"].text),
    "metadata": .object([key: notice]),
  ]))
}

func chatMessageReference(channelID: String, message: ChatValue) -> String? {
  let root = message["rootMessageId"].text
  let ids = [channelID, message["threadId"].text, root.isEmpty ? message.id : root, message.id]
  guard ids.allSatisfy({ UUID(uuidString: $0) != nil }) else { return nil }
  return ids.joined(separator: "/")
}

/// What stands under a message's words. The message names which parts of the Nessie catalogue to draw
/// and in which order; each part reads its own data. Display parts are drawn here (`NativeDisplayCard`),
/// parts that change something belong to `NativeInteractiveChatCard`. After the parts come the notes a
/// message itself can carry: a reply that used restricted sources, and confirmation of a post that
/// requires it.
struct ChatCards: View {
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
  /// components this build really draws count.
  static func replacesText(_ plan: ChatCardCatalogue.Plan) -> Bool {
    plan.components.contains { draws($0) && ChatCardCatalogue.replacing.contains($0) }
  }

  static func needsTextVersion(_ plan: ChatCardCatalogue.Plan) -> Bool {
    plan.unknown > 0 || plan.components.contains { !Self.draws($0) } || plan.unsupportedIntegration
  }

  /// A reply the reader can see, built from sources not everyone in the channel can reach.
  static func hasRestrictedSources(_ message: ChatValue) -> Bool {
    message["restrictedSources"].yes && message["restricted"] != .flag(true) && message["deletedAt"] == .null
  }

  var body: some View {
    let card = ChatCardContext(
      api: api, channel: channel, message: message, navigate: navigate)
    VStack(alignment: .leading, spacing: 8) {
      ForEach(plan.components, id: \.self) { component in
        if component == "IntegrationResults" {
          IntegrationResultsCards(channel: channel, message: message, navigate: navigate)
        } else if NativeDisplayCard.handles.contains(component) {
          NativeDisplayCard(card: card, component: component)
        } else if NativeInteractiveChatCard.handles.contains(component)
          && !(activityOnly && (component == "ContinueRun" || component == "RestartRun")) {
          NativeInteractiveChatCard(
            api: api, channel: channel, message: message, component: component, navigate: navigate,
            runChanged: runChanged)
        }
      }
      if Self.hasRestrictedSources(message) {
        ChatRestrictedMessageCard(card: card, mode: .shareable, changed: runChanged)
      }
      if message["requiresConfirmation"].yes, message["deletedAt"] == .null {
        ChatConfirmationControl(api: api, message: message, channel: channel)
      }
      if Self.needsTextVersion(plan) { NativeCardUnsupported() }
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
    // May draw nothing: a card that speaks for itself has no words to ask for.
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
