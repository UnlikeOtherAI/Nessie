import SwiftUI

/// The platform owns spacing and gestures. The screen binds each leaf and accessory.
private struct CatalogueActionRow<Accessories: View>: View {
  @EnvironmentObject private var palette: ChatPalette
  let title: String
  let preview: String
  let emphasis: Bool
  let running: Bool
  let failed: Bool
  let open: () -> Void
  @ViewBuilder let accessories: () -> Accessories

  var body: some View {
    Button(action: open) {
      HStack(alignment: .top, spacing: 12) {
        VStack(alignment: .leading, spacing: 3) {
          HStack(spacing: 6) {
            CatalogueTitle(value: title, emphasis: emphasis)
              .foregroundStyle(palette.text)
            if running {
              ProgressView().controlSize(.mini).tint(palette.link)
            } else if failed {
              Image(systemName: "exclamationmark.circle.fill")
                .font(.caption)
                .foregroundStyle(palette.danger)
            }
          }
          if !preview.isEmpty {
            CataloguePreview(value: preview)
              .foregroundStyle(palette.textMuted)
          }
        }
        Spacer(minLength: 8)
        VStack(alignment: .trailing, spacing: 4, content: accessories)
          .foregroundStyle(palette.textMuted)
      }
      .padding(.vertical, 4)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }
}

/// Platform catalogue implementation of the shared unread action row.
struct UnreadMessageRow: View {
  let model: UnreadMessageModel
  let openConversation: () -> Void

  init(item: ChatValue, openConversation: @escaping () -> Void) {
    let latest = item["latestMessage"]
    let preview: String
    if latest["restricted"].yes {
      preview = L("Restricted message")
    } else if latest["deleted"].yes {
      preview = L("Message deleted")
    } else if latest["content"].text.isEmpty {
      preview = L("New message")
    } else {
      preview = latest["content"].text
    }
    model = UnreadMessageModel(
      channelLabel: item["channelLabel"].text, preview: preview,
      createdAt: latest["createdAt"].text, unreadCount: item["unreadCount"].count)
    self.openConversation = openConversation
  }

  var body: some View {
    CatalogueActionRow(title: model[keyPath: UnreadMessageBindings.rowTitle],
      preview: model[keyPath: UnreadMessageBindings.rowPreview], emphasis: true,
      running: false, failed: false, open: openConversation) {
      ForEach(UnreadAccessoriesSlot.allCases, id: \.self) { accessory in
        switch accessory {
        case .relativeTime: CatalogueRelativeTime(timestamp: model[keyPath: UnreadMessageBindings.relativeTime])
        case .unreadBadge: CatalogueUnreadBadge(value: model[keyPath: UnreadMessageBindings.unreadBadge].formatted())
        }
      }
    }
  }
}

struct ConversationSummaryRow: View {
  let model: ConversationSummaryModel
  let lastActivityAt: String
  let running: Bool
  let failed: Bool
  let openConversation: () -> Void

  init(item: ChatValue, openConversation: @escaping () -> Void) {
    let progress = item["activeRun"]["progressLine"].text
    let preview = progress.isEmpty ? item["lastMessagePreview"].text : progress
    model = ConversationSummaryModel(
      title: item["titleIsDefault"].yes ? L("New conversation") : item["title"].text,
      preview: preview.isEmpty ? L("No messages yet") : preview,
      unreadCount: item["unreadCount"].count)
    lastActivityAt = item["lastActivityAt"].text
    running = item["activeRun"] != .null
    failed = !running && item["lastRunOutcome"].text == "failed"
    self.openConversation = openConversation
  }

  var body: some View {
    CatalogueActionRow(title: model[keyPath: ConversationSummaryBindings.rowTitle],
      preview: model[keyPath: ConversationSummaryBindings.rowPreview], emphasis: model.unreadCount > 0,
      running: running, failed: failed, open: openConversation) {
      CatalogueRelativeTime(timestamp: lastActivityAt)
      ForEach(ConversationAccessoriesSlot.allCases, id: \.self) { accessory in
        switch accessory {
        case .unreadBadge:
          let count = model[keyPath: ConversationSummaryBindings.unreadBadge]
          if count > 0 { CatalogueUnreadBadge(value: count.formatted()) }
        }
      }
    }
  }
}
