import NessieUI
import SwiftUI

/// What an agent has been doing: its conversations, what failed, whom it asked for help, and the technical logs.
struct AdminAgentActivity: View {
  let session: AdminSession
  let agentID: String
  @State private var logs = false
  @State private var messages = false

  var body: some View {
    NessieSectionHeader(adminText("agentPage.activity.conversations"))
    AdminAgentConversations(session: session, agentID: agentID, history: false)
    NessieSectionHeader(adminText("agentPage.activity.failedRuns"))
    AdminAgentLoad(
      session: session, path: AdminAgentPath.agent(agentID, "/run-failures"),
      failure: adminText("agents.runFailures.loadFailed")
    ) { failures($0["data"]["failures"].items) }
    AdminAgentLoad(
      session: session, path: AdminAgentPath.agent(agentID, "/children"),
      failure: adminText("agentPage.activity.helpersUnavailable")
    ) { helpers($0["data"].items) }
    NessieDisclosure(adminText("agentPage.activity.toolLog"), isExpanded: $logs) {
      AdminAgentLoad(session: session, path: AdminAgentPath.agent(agentID, "/activity")) { answer in
        let recent = answer["data"]["recentToolCalls"].items
        AdminAgentToolLog(
          session: session, entries: recent.isEmpty ? answer["data"]["currentRun"]["toolCalls"].items : recent)
      }
    }
    NessieSection {
      NessieListRow(
        adminText("agentPage.activity.messageDetails"), leading: .icon(.message), accessory: .chevron
      ) { messages = true }
    }
    .nessieSheet(adminText("agentPage.activity.messageDetails"), isPresented: $messages, size: .large) {
      AdminAgentMessageLog(session: session, agentID: agentID)
    }
  }

  @ViewBuilder private func failures(_ rows: [ChatValue]) -> some View {
    if rows.isEmpty {
      AdminAgentLine(adminText("agents.runFailures.empty"))
    } else {
      NessieSection {
        ForEach(rows, id: \.agentRunID) { row in
          NessieListRow(
            row["message"].text, subtitle: AdminAgentWords.date(row["failedAt"].text), leading: .icon(.warning),
            titleLines: 6)
        }
      }
    }
  }

  @ViewBuilder private func helpers(_ rows: [ChatValue]) -> some View {
    if !rows.isEmpty {
      NessieSection(adminText("agentPage.activity.helpersStarted")) {
        ForEach(rows, id: \.agentChildID) { child in
          let purpose = child["purpose"].text
          NessieListRow(
            child["name"].text, subtitle: purpose.isEmpty ? adminText("agents.subAgents.helper") : purpose,
            meta: AdminAgentRecord(child).status, leading: .icon(.bot), accessory: .chevron, subtitleLines: 3
          ) { session.open("/admin/agents/" + AdminAgentPath.part(child["agentId"].text)) }
        }
      }
    }
  }
}

extension ChatValue {
  fileprivate var agentRunID: String { self["runId"].text }
  fileprivate var agentChildID: String { self["agentId"].text }
}

/// The tools a run called, what came back, and the pictures they returned.
struct AdminAgentToolLog: View {
  let session: AdminSession
  let entries: [ChatValue]

  private func outcome(_ entry: ChatValue) -> String {
    switch entry["success"] {
    case .flag(true): return adminText("agents.tools.success")
    case .flag(false): return adminText("agents.tools.failed")
    default: return adminText("agents.tools.running")
    }
  }

  var body: some View {
    if entries.isEmpty {
      NessieEmptyState(adminText("agents.tools.noCalls"), icon: .tools)
    } else {
      ForEach(Array(entries.enumerated()), id: \.offset) { _, entry in
        let preview = entry["outputPreview"].text
        let took = entry["durationMs"].count
        NessieListRow(
          entry["toolName"].text,
          subtitle: String((preview.isEmpty ? entry["inputSummary"].text : preview).prefix(160)),
          meta: AdminAgentWords.joined([outcome(entry), took > 0 ? AdminAgentWords.number(took) + " ms" : nil]),
          leading: .icon(.tools), subtitleLines: 4)
        ForEach(entry["attachments"].items, id: \.agentAttachmentID) { image in
          let base = "/api/attachments/" + AdminAgentPath.part(image.agentAttachmentID)
          AdminAgentPhoto(session: session, path: base + (image["hasThumbnail"].yes ? "/thumbnail" : ""))
            .accessibilityLabel(image["filename"].text)
            .nessiePageMargin()
        }
      }
    }
  }
}

extension ChatValue {
  fileprivate var agentAttachmentID: String { self["attachmentId"].text }
}

/// The raw messages behind an agent's conversations, for finding out what it was really sent.
private struct AdminAgentMessageLog: View {
  let session: AdminSession
  let agentID: String

  private func role(_ role: String) -> String {
    switch role {
    case "user": return adminText("agents.messages.roles.user")
    case "system": return adminText("agents.messages.roles.system")
    default: return adminText("agents.messages.roles.assistant")
    }
  }

  private func words(_ message: ChatValue) -> String {
    let text = AdminAgentNotice.text(message["contentPreview"].text, notice: message["notice"])
    let plain = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    return plain.count <= 180 ? plain : String(plain.prefix(179)) + "…"
  }

  var body: some View {
    AdminAgentFeed(
      session: session, path: AdminAgentPath.agent(agentID, "/messages"),
      failure: adminText("agentPage.activity.messagePageUnavailable")
    ) { rows in
      if rows.isEmpty {
        NessieEmptyState(adminText("agentPage.activity.noVisibleMessages"), icon: .message)
      } else {
        NessieSection {
          ForEach(Array(rows.enumerated()), id: \.offset) { _, message in
            NessieListRow(
              role(message["role"].text), subtitle: words(message),
              meta: AdminAgentWords.date(message["timestamp"].text), subtitleLines: 6)
          }
        }
      }
    }
  }
}
