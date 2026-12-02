import SwiftUI

/// One result an integration posted on a message: an A2UI Basic surface or the older reviewed card.
enum IntegrationResult {
  case basic(BasicChatSurface)
  case legacy(LegacyIntegrationCard)

  /// At most four distinct Basic surfaces out of 32 examined, in message order.
  static func read(_ metadata: ChatValue) -> [IntegrationResult] {
    inspect(metadata).results
  }

  static func inspect(_ metadata: ChatValue) -> (results: [IntegrationResult], unsupported: Bool) {
    var ids = Set<String>()
    var examined = 0
    var output: [IntegrationResult] = []
    var unsupported = false
    for item in metadata["uiCards"].items {
      guard case .object(let fields) = item else { continue }
      if fields["version"] != nil || fields["createSurface"] != nil {
        examined += 1
        if examined <= 32, ids.count < 4 {
          if let surface = BasicChatSurface(item) {
            if ids.insert(surface.id).inserted { output.append(.basic(surface)) }
          } else {
            unsupported = true
          }
        }
      } else if let card = LegacyIntegrationCard(item) {
        output.append(.legacy(card))
      }
    }
    return (output, unsupported)
  }
}

/// The integration results of a message. An external assistant's activity folds into one disclosure.
struct IntegrationResultsCards: View {
  @EnvironmentObject private var palette: ChatPalette
  let channel: ChatValue
  let message: ChatValue
  let navigate: (String) -> Void
  let openInWeb: (() -> Void)?

  var body: some View {
    let results = IntegrationResult.read(message["metadata"])
    let showsActivity = channel["systemChannelType"].text == "external_agent"
      && message["role"].text == "assistant"
    let activity = showsActivity ? results.compactMap { result -> LegacyIntegrationCard? in
      guard case .legacy(let card) = result, card.isActivity else { return nil }
      return card
    } : []
    if !activity.isEmpty {
      DisclosureGroup(L("Thought process")) {
        ForEach(Array(activity.enumerated()), id: \.offset) { _, card in
          LegacyIntegrationCardView(card: card, navigate: navigate)
        }
      }.foregroundStyle(palette.text)
    }
    ForEach(Array(results.enumerated()), id: \.offset) { _, result in
      switch result {
      case .basic(let surface): BasicChatCard(surface: surface, openInWeb: openInWeb)
      case .legacy(let card):
        if !showsActivity || !card.isActivity { LegacyIntegrationCardView(card: card, navigate: navigate) }
      }
    }
  }
}

/// A reviewed integration card on the work surface: product and status, title, fields and links.
private struct LegacyIntegrationCardView: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: LegacyIntegrationCard
  let navigate: (String) -> Void

  var body: some View {
    ChatCardShell {
      ChatCardHeader(
        eyebrow: card.product, title: card.title, pill: card.status.label, tone: tone(card.status))
      if !card.summary.isEmpty { Text(card.summary).font(.subheadline).foregroundStyle(palette.text) }
      ForEach(Array(card.fields.enumerated()), id: \.offset) { _, field in
        // A label and its value stack when the column is narrow or the text is large.
        ViewThatFits(in: .horizontal) {
          HStack(alignment: .firstTextBaseline) {
            Text(field["label"].text).foregroundStyle(palette.textMuted)
            Spacer(minLength: 8)
            Text(field["value"].text).foregroundStyle(palette.text).multilineTextAlignment(.trailing)
          }
          VStack(alignment: .leading, spacing: 1) {
            Text(field["label"].text).foregroundStyle(palette.textMuted)
            Text(field["value"].text).foregroundStyle(palette.text)
          }
        }.font(.caption)
      }
      ForEach(Array(card.actions.enumerated()), id: \.offset) { _, action in
        let href = card.href(action)
        if let href, href.hasPrefix("/") {
          ChatCardLink(title: action["label"].text) { navigate(href) }
        } else if let href, let url = URL(string: href) {
          Link(action["label"].text, destination: url).font(.subheadline.weight(.semibold))
            .foregroundStyle(palette.link).frame(minHeight: 44)
        } else {
          Text(action["label"].text).font(.caption).foregroundStyle(palette.textMuted)
        }
      }
    }
  }

  private func tone(_ status: LegacyIntegrationCard.Status) -> ChatCardTone {
    switch status {
    case .completed: return .success
    case .failed: return .danger
    case .warning, .needsSetup: return .warning
    case .running, .queued: return .accent
    case .idle: return .neutral
    }
  }
}
