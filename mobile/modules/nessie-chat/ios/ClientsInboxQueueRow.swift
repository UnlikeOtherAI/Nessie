import NessieUI
import SwiftUI

/// How long a customer has waited for an answer, short: "5m", "3h", "2d".
func inboxWait(_ since: String, now: Date = Date()) -> String {
  guard let date = inboxDate(since) else { return "" }
  let minutes = max(0, Int(now.timeIntervalSince(date) / 60))
  let unit: Duration.UnitsFormatStyle.Unit = minutes >= 1440 ? .days : minutes >= 60 ? .hours : .minutes
  let seconds = minutes >= 1440 ? minutes / 1440 * 86_400 : minutes >= 60 ? minutes / 60 * 3600 : minutes * 60
  return Duration.seconds(seconds).formatted(
    .units(allowed: [unit], width: .narrow, zeroValueUnits: .show(length: 1)).locale(chatLocale()))
}

/// One Inbox row: who, what was last said and by whom, how long it has waited and who holds it.
struct ClientsInboxQueueRow: View {
  let api: ChatAPI
  let row: ChatValue
  var presence: [String: String]?
  private var latest: ChatValue { row["latestMessage"] }
  private var unread: Int { row["unreadCount"].count }
  private var provider: String { row["provider"].text }

  private var name: String { inboxCustomerName(row["customerLabel"].text, provider: provider) }

  var body: some View {
    HStack(alignment: .top, spacing: NessieSpace.s12) {
      ClientsFace(api: api, name: name, path: row["pictureUrl"].text, mark: commsProviderMark(provider))
      facts
    }
  }
  private var facts: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack {
        Text(name)
          .fontWeight(unread > 0 ? .bold : .medium)
        Spacer()
        if let date = inboxDate(row["latestMessageAt"].text) { Text(date, style: .relative).font(.caption) }
        Image(systemName: "chevron.right").font(.caption)
      }
      if !subject.isEmpty { Text(subject).lineLimit(1) }
      ClientsInboxReceipt(delivery: row["latestDelivery"], provider: provider, sent: latest["occurredAt"].text)
      preview
      if unread > 0 { Text(inboxFormat("queue.unread", ["count": String(unread)])).font(.caption).bold() }
      Text([inboxText("providers." + provider), inboxText("states." + row["state"].text),
        waiting].filter { !$0.isEmpty }.joined(separator: " · "))
        .font(.caption).foregroundStyle(.secondary)
      if row["lifecycle"] != .null {
        NessiePill(inboxStageLabel(row["lifecycle"]), stage: clientsStage(row["lifecycle"]))
      }
      owner.font(.caption)
    }
  }

  /// An email's subject says what the name does not; a chat's topic is its first words again.
  private var subject: String {
    guard provider == "email" else { return latest.id.isEmpty && latest == .null ? row["topic"].text : "" }
    let count = row["conversationCount"].count
    return count > 1 ? inboxFormat("sender.conversations", ["count": String(count)]) : row["topic"].text
  }
  private var waiting: String {
    let wait = inboxWait(row["oldestNeedsReplyAt"].text)
    return wait.isEmpty ? "" : inboxFormat("reader.waitingFor", ["wait": wait])
  }
  @ViewBuilder private var preview: some View {
    let inbound = latest["kind"].text == "inbound"
    let attachment = latest["attachment"].text
    if !attachment.isEmpty || !latest["preview"].text.isEmpty {
      HStack(alignment: .top, spacing: 4) {
        if inbound {
          Image(systemName: "arrow.down.left").foregroundStyle(.orange)
            .accessibilityLabel(inboxText("dashboard.inbox.customerWroteLast"))
        }
        if !attachment.isEmpty { Label(inboxText("attachments." + attachment), systemImage: "paperclip") }
        else { Text(latest["preview"].text).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
      }
    }
  }
  /// The holder's name, and in words whether they are there, where the web rings their picture.
  private func held(by holder: String) -> String {
    let user = row["assignedUserId"].text
    guard !user.isEmpty, let presence else { return holder }
    let state = presence[user].flatMap { $0.isEmpty ? nil : $0 } ?? "offline"
    return holder + " · " + workText("dashboard.members.status." + state)
  }
  /// A personal channel is its owner's; otherwise a person wins over the channel's agent.
  @ViewBuilder private var owner: some View {
    let holder = row["assignedUserLabel"].text
    let agent = row["automation"]["agent"]["name"].text
    let state = row["automation"]["state"].text
    if row["audience"].text == "personal" { Label(inboxText("audience.onlyYou"), systemImage: "lock") }
    else if !holder.isEmpty { Label(held(by: holder), systemImage: "person.crop.circle") }
    else if !agent.isEmpty && ["on", "working", "awaiting_approval"].contains(state) {
      Label(agent, systemImage: "cpu")
    } else if !agent.isEmpty && state == "paused_by_agent" {
      Label(inboxFormat("queue.agentNeedsHelp", ["agent": agent]), systemImage: "cpu").foregroundStyle(.orange)
    }
  }
}

/// "WhatsApp via Support": the network and which of the team's addresses it arrived at.
func inboxVia(_ conversation: ChatValue, endpoints: [ChatValue]) -> String {
  let channel = endpoints.first { $0.id == conversation["endpointId"].text }?.label ?? ""
  return inboxFormat("reader.via", ["provider": inboxText("providers." + conversation["provider"].text),
    "channel": channel.isEmpty ? inboxText("queue.accountUnavailable") : channel])
}

struct ClientsInboxCopyLink: View {
  let api: ChatAPI
  let conversationID: String
  @State private var copied = false

  var body: some View {
    if let origin = api.adminOrigin {
      Button(inboxText(copied ? "reader.linkCopied" : "reader.copyLink")) {
        UIPasteboard.general.string = origin.appendingPathComponent("comms/conversations")
          .appendingPathComponent(conversationID).absoluteString
        copied = true
      }
    }
  }
}
