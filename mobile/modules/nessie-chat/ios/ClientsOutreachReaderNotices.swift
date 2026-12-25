import NessieUI
import SwiftUI

/// What a person has to know before reading on: that it failed, changed, is on its way or is not theirs
/// to change. A message that simply waits to be reviewed says nothing.
struct ReachReaderNotices: View {
  let item: ChatValue
  /// The message as it is saved now.
  let saved: [String: ChatValue]
  /// What this person had typed when someone else changed it.
  let conflict: [String: ChatValue]?
  /// Sending is refused for the address it goes from, and there is no other to offer.
  let cannotSend: Bool
  let mediaRefused: Bool
  /// Whom the message before this one went to, said once on the next one.
  let justSent: String
  let perform: (String) -> Void
  let reapply: () -> Void
  let discard: () -> Void
  let navigate: (String) -> Void

  private var status: String { item["status"].text }
  private var email: Bool { item["channel"].text == "email" }
  private var canChange: Bool { item["canChange"].yes }

  var body: some View {
    if conflict != nil { conflicted }
    if !justSent.isEmpty {
      NessieNotice(reachText("b.notice.justSent", ["name": justSent, "next": item["recipient"].label]),
        tone: .success)
    }
    if !canChange { NessieNotice(reachText("b.notice.readOnly"), tone: .neutral) }
    if item["staleFollowupConversationId"] != .null {
      NessieNotice(reachText("b.followup.stale"), tone: .warning) {
        conversation(item["staleFollowupConversationId"].text)
      }
    }
    if status == "to_review" && item["failure"] != .null {
      NessieNotice(
        reachText("b.notice.notSent", ["time": when(item["failure"]["at"])]) + " "
          + reachText("b.failure." + item["failure"]["code"].text),
        tone: .danger)
    } else if mediaRefused {
      NessieNotice(reachText("b.failure.media"), tone: .danger)
    }
    if cannotSend { NessieNotice(reachText("b.notice.cannotSend", ["from": item["from"].text]), tone: .neutral) }
    if status == "to_review" && item["agent"] != .null,
      let date = reachDate(item["suggestedSendAt"].text), date > Date() {
      NessieNotice(reachText("b.notice.suggested",
        ["agent": item["agent"]["name"].text, "when": date.formatted()]))
    }
    state
  }

  private func when(_ value: ChatValue) -> String { reachDate(value.text)?.formatted() ?? "" }
  private func someone(_ value: ChatValue) -> String {
    value.text.isEmpty ? reachText("b.notice.someone") : value.text
  }

  @ViewBuilder private var state: some View {
    switch status {
    case "sending": NessieSpinner(reachText("b.notice.sending"))
    case "scheduled":
      if let date = reachDate(item["scheduled"]["at"].text) {
        NessieNotice(reachText(canChange ? "b.notice.scheduled" : "b.notice.scheduledReadOnly",
          ["when": date.formatted(), "by": someone(item["scheduled"]["by"])])) {
          if canChange { NessieLink(reachText("b.actions.unschedule")) { perform("unschedule") } }
        }
      }
    case "with_agent":
      NessieNotice(withAgent, title: reachText("b.views.with_agent")) {
        if canChange { NessieLink(reachText("b.actions.takeBack")) { perform("restore") } }
      }
    case "skipped":
      NessieNotice(
        item["skipped"] == .null ? reachText("b.views.skipped") : reachText("b.notice.skipped",
          ["by": someone(item["skipped"]["by"]), "time": when(item["skipped"]["at"])]),
        tone: .neutral) {
        if canChange { NessieLink(reachText("b.actions.restore")) { perform("restore") } }
      }
    case "sent":
      NessieNotice(sentLine, tone: .success) { conversation(item["sent"]["conversationId"].text) }
    default: EmptyView()
    }
  }

  private var withAgent: String {
    let note = "“" + item["sentBack"]["note"].text + "”"
    guard item["agent"] != .null else { return note }
    return reachText("b.notice.withAgent", [
      "agent": item["agent"]["name"].text, "by": someone(item["sentBack"]["by"]),
      "time": when(item["sentBack"]["at"])
    ]) + "\n" + note
  }

  private var sentLine: String {
    guard item["sent"] != .null else { return delivery }
    let line = reachText("b.notice.sent",
      ["by": someone(item["sent"]["by"]), "time": when(item["sent"]["at"])])
    return email ? line + "\n" + delivery : line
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
        let mine = conflict?[key]?.text ?? "", theirs = saved[key]?.text ?? ""
        if mine != theirs { DocsComparison(changes: DocsVersionDiff.changes(from: theirs, to: mine)) }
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
