import SwiftUI

/// The platform owns spacing and gestures. The screen binds each leaf and accessory.
private struct CatalogueActionRow<Accessories: View>: View {
  let title: String
  let preview: String
  let emphasis: Bool
  let open: () -> Void
  @ViewBuilder let accessories: () -> Accessories

  var body: some View {
    Button(action: open) {
      HStack {
        VStack(alignment: .leading) {
          CatalogueTitle(value: title, emphasis: emphasis)
          if !preview.isEmpty { CataloguePreview(value: preview) }
        }
        Spacer()
        VStack(alignment: .trailing, content: accessories)
      }
    }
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
      preview: model[keyPath: UnreadMessageBindings.rowPreview], emphasis: true, open: openConversation) {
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
  let openConversation: () -> Void

  init(item: ChatValue, openConversation: @escaping () -> Void) {
    let progress = item["activeRun"]["progressLine"].text
    let preview = progress.isEmpty ? item["lastMessagePreview"].text : progress
    model = ConversationSummaryModel(
      title: item["titleIsDefault"].yes ? L("New conversation") : item["title"].text,
      preview: preview.isEmpty ? L("No messages yet") : preview,
      unreadCount: item["unreadCount"].count)
    lastActivityAt = item["lastActivityAt"].text
    self.openConversation = openConversation
  }

  var body: some View {
    CatalogueActionRow(title: model[keyPath: ConversationSummaryBindings.rowTitle],
      preview: model[keyPath: ConversationSummaryBindings.rowPreview], emphasis: model.unreadCount > 0,
      open: openConversation) {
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
