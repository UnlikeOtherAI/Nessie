import SwiftUI

/// What an agent recorded for one customer message, said whole: who recorded it, what changes, where it
/// stands, and why a settled proposal did not happen.
struct ClientsInboxRecordLine: View {
  let item: ChatValue
  let busy: Bool
  let decide: (String) -> Void
  let navigate: (String) -> Void
  private var status: String { item["status"].text }
  private var kind: String { item["value"]["kind"].text }
  private var waiting: Bool { status == "awaiting_approval" && !item["approvalId"].text.isEmpty }
  /// Consent needs the whole action on screen: a next step with no named assignee is not offered.
  private var showable: Bool { kind != "follow_up" || !item["proposal"]["assigneeName"].text.isEmpty }
  private var trouble: Bool { ["failed", "expired", "declined"].contains(status) }

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(status == "applied" && ["stage", "follow_up"].contains(kind) ? what
        : inboxFormat("records.by", ["agent": item["agent"]["name"].text, "what": what]))
      if waiting { Text(inboxText("records.suggestion")).font(.caption).foregroundStyle(.secondary) }
      if !["applied", "scheduled", "woke"].contains(status) && !trouble {
        Text(inboxText(waiting && !item["canDecide"].yes ? "records.waitingForResponder" : "records.status." + status))
          .font(.caption).foregroundStyle(.secondary)
      }
      if trouble { failure }
      if waiting && item["canDecide"].yes {
        if showable {
          HStack {
            Button(inboxText("records.approve")) { decide("approved") }
            Button(inboxText("records.cancel")) { decide("rejected") }
          }.buttonStyle(.borderless).disabled(busy)
        } else { Text(inboxText("records.assigneeUnknown")).font(.caption).foregroundStyle(.orange) }
      }
    }
  }

  @ViewBuilder private var failure: some View {
    let known = ["person_required", "other_team", "presser_not_on_channel", "malformed", "no_record",
      "no_stage_field", "unknown_stage", "crm_confirmation", "record_changed", "cancelled", "expired"]
    let reason = item["failureReason"].text.isEmpty ? status : item["failureReason"].text
    Text(inboxText("records.failures." + (known.contains(reason) ? reason : "crm_refused")))
      .font(.caption).foregroundStyle(.orange)
    let record = item["proposal"]["clientRecord"]
    if record != .null && ["failed", "expired"].contains(status) {
      Button(inboxText("records.openRecord")) {
        navigate("/comms/records/" + ["provider", "teamId", "objectId", "recordId"]
          .map { inboxSegment(record[$0].text) }.joined(separator: "/"))
      }.buttonStyle(.borderless)
    }
  }

  private var what: String {
    let value = item["value"]
    let proposal = item["proposal"]
    let phase = status == "applied" ? "done" : "proposed"
    let name = proposal["clientLabel"].text.isEmpty ? inboxText("records.thisClient") : proposal["clientLabel"].text
    switch kind {
    case "stage":
      if phase == "proposed", !proposal["currentStage"].text.isEmpty {
        return inboxFormat("records.stageFrom",
          ["client": name, "from": proposal["currentStage"].text, "to": value["stage"].text])
      }
      return inboxFormat("records.stage." + phase, ["client": name, "stage": value["stage"].text])
    case "follow_up":
      let assignee = proposal["assigneeName"].text
      return inboxFormat("records.followUp." + phase, ["client": name, "title": value["title"].text,
        "assignee": assignee.isEmpty ? inboxText("records.unknownAssignee") : assignee,
        "date": NativeApprovalTime.day(value["dueDate"].text, locale: chatLocale())])
    case "outcome":
      return inboxFormat("records.outcome", ["outcome": inboxText("records.outcomes." + value["outcome"].text)])
    case "notify":
      return inboxFormat("records.notify", ["reason": inboxText("records.notifyReasons." + value["reason"].text)])
    case "return_at":
      let at = inboxDate(value["at"].text)?.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened,
        locale: chatLocale())) ?? value["at"].text
      return inboxFormat(status == "woke" ? "records.returned" : "records.returnAt", ["time": at])
    default: return inboxText("records.note")
    }
  }
}
