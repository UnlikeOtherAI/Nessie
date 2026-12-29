import NessieUI
import SwiftUI

/// The end of a reply thread as a card of the threads inbox shows it, through the conversation's own view.
struct ChatThreadExcerpt {
  /// How many of the newest replies are shown.
  var replies: Int
  /// The latest reply the list knows of; the card reads its thread again when this moves.
  var revision: String
  /// What stands between the message and its newest replies.
  var earlier: AnyView?
}

func threadWord(_ key: String) -> String { localizedText(key, table: "ThreadInbox") }

func threadCount(_ key: String, _ count: Int) -> String {
  let language = chatLocale().language.languageCode?.identifier ?? "en"
  let form = count == 1 ? "one" : language == "cs" && (2...4).contains(count) ? "few" : "other"
  return threadWord(key + "_" + form).replacingOccurrences(of: "{{count}}", with: String(count))
}

/// One reply thread of the inbox: the message it answers, its newest replies and a reply box.
struct ThreadInboxCard: View {
  private static let recentReplies = 3

  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let item: ChatValue
  let directory: ChatDirectory?
  let marking: Bool
  let navigate: (String) -> Void
  let markRead: () -> Void

  private var channel: ChatValue? { directory?.channels.first { $0.id == item["channelId"].text } }
  private var title: String { item["threadTitle"].text }
  private var room: String {
    if let channel, channel["type"].text == "dm" { return channel.label }
    return "#" + item["channelLabel"].text
  }
  private var repliesPath: String {
    conversationPath + "/replies/" + item["rootMessageId"].text
  }
  private var conversationPath: String {
    "/channels/" + item["channelId"].text + "/threads/" + item["threadId"].text
  }

  /// A conversation opens as itself; a reply in a room's General thread opens its reply panel.
  private func open() { navigate(title.isEmpty ? repliesPath : conversationPath) }

  private var status: String {
    [
      title.isEmpty ? nil : room,
      threadCount("threadInbox.replyCount", item["replyCount"].count),
      item["unread"].yes ? threadWord("threadInbox.newActivity") : nil
    ].compactMap { $0 }.joined(separator: " · ")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      Button(action: open) {
        NessieCardHeader(title.isEmpty ? room : title, status: status)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      NessieButtonRow {
        if item["unread"].yes {
          NessieButton(
            threadWord(marking ? "threadInbox.markingRead" : "threadInbox.markRead"),
            variant: .primary, size: .compact, action: markRead
          ).disabled(marking)
        }
        NessieButton(threadWord("threadInbox.openThread"), variant: .secondary, size: .compact, action: open)
      }
      if let channel, let directory {
        ChatConversation(
          api: api, channel: channel, thread: item["threadId"].text, root: item["rootMessageId"].text,
          agents: directory.agents, mentions: directory.mentions, navigate: navigate, inline: true
        )
        .environment(\.chatSurfaceCopy, surfaceCopy)
      } else {
        ChatMarkdown(text: item["root"]["content"].text)
        ChatMarkdown(text: item["latestReply"]["content"].text)
      }
    }
    // Inside a list row every button must answer for itself.
    .buttonStyle(.borderless)
  }

  private var surfaceCopy: ChatSurfaceCopy {
    let hidden = item["replyCount"].count - Self.recentReplies
    let earlier = hidden > 0 ? AnyView(
      Button { navigate(repliesPath) } label: {
        NessieTranscriptDivider(threadCount("threadInbox.earlierReplies", hidden))
      }
      .accessibilityLabel(threadCount("threadInbox.openEarlierReplies", hidden))
    ) : nil
    return ChatSurfaceCopy(
      excerpt: ChatThreadExcerpt(replies: Self.recentReplies, revision: item["latestReply"].id, earlier: earlier))
  }
}
