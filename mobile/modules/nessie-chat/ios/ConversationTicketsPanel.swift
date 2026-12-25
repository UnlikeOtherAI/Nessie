import NessieUI
import SwiftUI

/// A project conversation's Tickets: the agent's conversation list, narrowed by the server to its ticket
/// work in that project. A row opens that conversation wherever it lives.
struct ConversationTicketsPanel: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let agentID: String
  let projectID: String
  let channelID: String
  let threadID: String
  /// Moves when a conversation changed, so the list reads again.
  let revision: Int
  let navigate: (String) -> Void
  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  @State private var attempt = 0

  private var path: String {
    // The whole records: the summaries leave out what was said last and how the last run stands.
    "/api/v1/agents/" + agentID + "/conversations?work=ticket&projectId=" + projectID + "&limit=15"
  }

  private func destination(_ row: ChatValue) -> String? {
    let room = row["channel"].id.isEmpty ? channelID : row["channel"].id
    guard row.id.isUUID, room.isUUID else { return nil }
    return "/channels/" + room + "/threads/" + row.id
  }

  private func row(_ record: ChatValue) -> some View {
    let title = ConversationRules.title(record)
    let kind = record["source"]["kind"].text
    let unread = record["unreadCount"].count
    let active = record["activeRun"].isObject
    let progress = record["activeRun"]["progressLine"].text
    let said = progress.isEmpty ? chatLastMessageLine(record) : progress
    return NessieConversationRow(
      title.isEmpty ? L("Conversation") : title,
      preview: said.isEmpty ? L("No messages yet") : said,
      time: ChatTranscript.relative(record["lastActivityAt"].text),
      unreadCount: unread, sourceIcon: .checklist, sourceLabel: ConversationRules.sourceLabel(kind),
      isSelected: record.id == threadID,
      runningLabel: active ? L("Running") : nil,
      failedLabel: record["lastRunOutcome"].text == "failed" ? L("Failed") : nil,
      unreadLabel: String(format: L("%lld unread"), Int64(unread)),
      action: { if let target = destination(record) { navigate(target) } }
    ).disabled(destination(record) == nil)
  }

  var body: some View {
    ScrollView {
      NessieLoadState(phase, skeleton: .list, retry: { attempt += 1 }) { rows in
        if rows.isEmpty {
          NessieEmptyState(L("No conversations yet"), icon: .conversations)
        } else {
          NessieSection { ForEach(rows, id: \.id) { row($0) } }.nessiePageMargin()
        }
      }
    }
    .background(palette.surface)
    .task(id: path + "/" + String(revision + attempt)) { await load() }
  }

  @MainActor private func load() async {
    do {
      let page = try await api.page(path, forceNetwork: true)
      guard api.isActive, !Task.isCancelled else { return }
      guard case .array = page["data"] else { throw ChatFailure(message: L("Conversations could not be loaded.")) }
      phase = .loaded(page["data"].items.filter { $0.id.isUUID })
    } catch where !Task.isCancelled && api.isActive {
      if case .loaded = phase, !chatAccessLost(error) { return }
      phase = .failed(chatProblem(error, fallback: L("Conversations could not be loaded.")))
    } catch {}
  }
}
