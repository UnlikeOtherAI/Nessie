import NessieUI
import SwiftUI

/// What a person has to know before reading on: that it failed, changed, is on its way or is not theirs
/// to change. A message that simply waits to be reviewed says nothing.
struct ReachReaderNotices: View {
  let item: ChatValue
  let conflict: [String: ChatValue]?
  /// Sending is refused for the address it goes from, and there is no other to offer.
  let cannotSend: Bool
  let mediaRefused: Bool
  let perform: (String) -> Void
  let reapply: () -> Void
  let discard: () -> Void
  let navigate: (String) -> Void

  private var status: String { item["status"].text }
  private var email: Bool { item["channel"].text == "email" }
  private var canChange: Bool { item["canChange"].yes }

  var body: some View {
    if conflict != nil { conflicted }
    if !canChange { NessieNotice(reachText("b.notice.readOnly"), tone: .neutral) }
    if item["staleFollowupConversationId"] != .null {
      NessieNotice(reachText("b.followup.stale"), tone: .warning) {
        conversation(item["staleFollowupConversationId"].text)
      }
    }
    if status == "to_review" && item["failure"] != .null {
      NessieNotice(reachText("b.failure." + item["failure"]["code"].text), tone: .danger)
    } else if mediaRefused {
      NessieNotice(reachText("b.failure.media"), tone: .danger)
    }
    if cannotSend { NessieNotice(reachText("b.notice.cannotSend", ["from": item["from"].text]), tone: .neutral) }
    state
  }

  @ViewBuilder private var state: some View {
    switch status {
    case "sending": NessieSpinner(reachText("b.notice.sending"))
    case "scheduled":
      if let date = reachDate(item["scheduled"]["at"].text) {
        NessieNotice(reachText("b.notice.scheduledReadOnly",
          ["when": date.formatted(), "by": item["scheduled"]["by"].text])) {
          if canChange { NessieLink(reachText("b.actions.unschedule")) { perform("unschedule") } }
        }
      }
    case "with_agent":
      NessieNotice(item["sentBack"]["note"].text, title: reachText("b.views.with_agent")) {
        if canChange { NessieLink(reachText("b.actions.takeBack")) { perform("restore") } }
      }
    case "skipped":
      NessieNotice(reachText("b.views.skipped"), tone: .neutral) {
        if canChange { NessieLink(reachText("b.actions.restore")) { perform("restore") } }
      }
    case "sent": NessieNotice(delivery, tone: .success) { conversation(item["sent"]["conversationId"].text) }
    default: EmptyView()
    }
  }

  private var delivery: String {
    guard email else { return reachText("b.views.sent") }
    let report = item["deliveryReport"].text
    let opened = reachDate(item["firstOpenedAt"].text).map { reachText("b.tracking.loaded", ["time": $0.formatted()]) }
    return [
      reachText("b.tracking." + (report.isEmpty ? "sent" : report)),
      opened ?? reachText(item["pixelIssued"].yes ? "b.tracking.pending" : "b.tracking.off")
    ].joined(separator: "\n")
  }

  @ViewBuilder private func conversation(_ id: String) -> some View {
    if !id.isEmpty {
      NessieLink(reachText("b.notice.openConversation")) { navigate("/comms/conversations/" + id) }
    }
  }

  private var conflicted: some View {
    NessieNotice(reachText("b.history.compare"), title: reachText("b.history.local"), tone: .warning) {
      ForEach(["to", "cc", "subject", "body"], id: \.self) { key in
        if let value = conflict?[key], !value.text.isEmpty {
          Text(value.text).nessieText(.body, .ink).textSelection(.enabled)
        }
      }
      NessieButtonRow {
        if status == "to_review" && canChange {
          NessieButton(reachText("b.history.reapply"), size: .compact, action: reapply)
        }
        NessieButton(reachText("b.history.discard"), variant: .plain, size: .compact, action: discard)
      }
    }
  }
}
