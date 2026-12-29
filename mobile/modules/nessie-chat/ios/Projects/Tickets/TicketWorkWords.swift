import Foundation
import NessieUI

/// How ticket work reads to the people on a project: the web's `ticket-work-presentation.ts`. The chip
/// in the ticket sheet, the dot on a board card and a column's badge all say the same state in the same
/// words. None of it names a machine.
enum TicketWorkWords {
  static let ui = "triggers.ticket.workUi."

  /// The live statuses: `queued`, `active`, `parked` and `waiting_machine`.
  static func isLive(_ status: String) -> Bool { ["queued", "active", "parked", "waiting_machine"].contains(status) }

  static func status(_ status: String) -> String { ticketsText(ui + "status." + status) }
  static func reason(_ reason: String) -> String? {
    reason.isEmpty ? nil : ticketsText(ui + "reason." + reason)
  }

  /// Somebody's own assistant, attributed to its owner as every ticket surface does.
  static func delegatedName(_ owner: ChatValue) -> String {
    let name = owner["name"].text
    return ticketsText("common.delegatedTicket.identity", [
      "name": name.isEmpty ? ticketsText("common.delegatedTicket.formerMember") : name,
    ])
  }

  private static func history(_ key: String) -> String { ticketsText(ui + "history." + key) }

  /// The colour of the dot beside the agent: a state in a tone.
  static func tone(_ status: String) -> NessieTone {
    switch status {
    case "queued", "waiting_machine": return .warning
    case "active": return .success
    case "parked": return .info
    case "failed": return .danger
    default: return .neutral
    }
  }

  /// What a wake was for.
  static func wakeReason(_ reason: String) -> String { ticketsText("triggers.ticket.delivery.wakeReasons." + reason) }

  /// "CTO · working · started 14:05"
  static func headline(_ record: ChatValue) -> String {
    let goalOwnsStatus = record["goalEnabled"].yes && record["status"].text == "active"
    return ticketsText(ui + (goalOwnsStatus ? "goalHeadline" : "headline"), [
      "agent": record["agent"]["name"].text, "status": status(record["status"].text),
      "time": ticketClock(record["startedAt"].text),
    ])
  }

  /// A refused move back that left this record parked, if the ticket's newest skip is one.
  static func refusedReentry(_ record: ChatValue, lastSkip: ChatValue?) -> ChatValue? {
    record["status"].text == "parked" && lastSkip?["reentry"].yes == true
      && lastSkip?["triggerId"].text == record["triggerId"].text ? lastSkip : nil
  }

  /// Live work that waits for a machine, in the chip's words.
  static func machineWait(_ record: ChatValue) -> String? {
    let offline = record["machineOfflineSince"].text
    let since = offline.isEmpty ? "" : ticketsText(ui + "since", ["time": ticketClock(offline)])
    if record["status"].text == "queued" {
      let why = ["queued_no_free_machine", "queued_machines_offline"].contains(record["stateReason"].text)
        ? reason(record["stateReason"].text) : nil
      if record["queuePosition"].count > 0 {
        let position = ["position": String(record["queuePosition"].count)]
        return why.map { ticketsText(ui + "queuePositionReason", position.merging(["reason": $0]) { a, _ in a }) }
          ?? ticketsText(ui + "queuePosition", position)
      }
      return why.map { ticketsText(ui + "queueReason", ["reason": $0]) } ?? ticketsText(ui + "queuedForMachine")
    }
    guard record["status"].text == "waiting_machine" else { return nil }
    switch record["stateReason"].text {
    case "machine_offline": return ticketsText(ui + "machineOffline", ["since": since])
    case "machine_access_not_set_up": return ticketsText(ui + "machineAccessNotSetUp")
    case "machine_access_suspended": return ticketsText(ui + "machineAccessSuspended")
    default: return nil
    }
  }

  /// The line under the headline: why it stopped, or why it waits.
  static func stateLine(_ record: ChatValue, lastSkip: ChatValue?) -> String? {
    let why = record["stateReason"].text
    let endedAt = record["endedAt"].text
    let ended = endedAt.isEmpty ? "" : ticketsText(ui + "endedAt", ["time": ticketClock(endedAt)])
    let state = record["status"].text
    switch why {
    case "limit_wakes":
      let remedy = ticketsText(ui + "limitRemedy")
      return ticketsPlural(ui + "stoppedWakes", record["wakeCount"].count, ["remedy": remedy])
    case "limit_hours": return ticketsText(ui + "stoppedHours", ["remedy": ticketsText(ui + "limitRemedy")])
    case "limit_cost": return ticketsText(ui + "stoppedCost", ["remedy": ticketsText(ui + "limitRemedy")])
    case "limit_daily": return ticketsText(ui + "stoppedDaily")
    case "machine_access_ended" where !isLive(state): return ticketsText(ui + "machineAccessEnded")
    default: break
    }
    if let refused = refusedReentry(record, lastSkip: lastSkip) {
      return skipSentence(refused["reason"].text, reentry: true)
    }
    if state == "parked" { return ticketsText(ui + "parkedInReview") }
    if let waiting = machineWait(record) { return waiting }
    guard let named = reason(why) else { return nil }
    let capitalised = named.prefix(1).description.uppercased() + named.dropFirst()
    return ticketsText(ui + "stateReasonLine", ["reason": capitalised, "time": ended])
  }

  /// "Ran without a machine: …": the stable refusal reason, never server English.
  static func machineRefusal(_ record: ChatValue) -> String? {
    guard record["machineRefusal"] != .null, isLive(record["status"].text) else { return nil }
    return ticketsText("triggers.ticket.delivery.machineRefusal." + record["machineRefusal"]["reason"].text)
  }

  /// What one `work_*` row says happened, and why.
  static func historyPhrase(_ entry: ChatValue) -> String {
    let why = entry["reason"].text.isEmpty ? nil : reason(entry["reason"].text)
    func because(_ reason: String?) -> String {
      reason.map { history("because").replacingOccurrences(of: "{{reason}}", with: $0) } ?? ""
    }
    func waiting(_ key: String) -> String {
      ticketsText(ui + "history." + key, ["what": machineWaitPhrase(entry["reason"].text)])
    }
    switch entry["eventType"].text {
    case "work_started":
      if entry["status"].text == "queued" { return history("startedQueued") }
      return entry["status"].text == "waiting_machine" ? waiting("startedWaiting") : history("started")
    case "work_queued":
      if entry["previousReason"].text == "machine_offline" {
        return ticketsText(ui + "history.queuedAfterOffline", ["reason": because(why)])
      }
      return why.map { ticketsText(ui + "history.queuedReason", ["reason": $0]) } ?? history("queued")
    case "work_paused":
      return why.map { ticketsText(ui + "history.pausedReason", ["reason": $0]) } ?? history("parked")
    case "work_resumed":
      if entry["previousReason"].text == "machine_offline" { return history("resumedOnline") }
      if entry["status"].text == "queued" { return history("resumedQueued") }
      return entry["status"].text == "waiting_machine" ? waiting("resumedWaiting") : history("resumed")
    case "work_ended":
      return why.map { ticketsText(ui + "history.endedReason", ["reason": $0]) } ?? history("ended")
    default: return entry["eventType"].text
    }
  }

  private static func machineWaitPhrase(_ reason: String) -> String {
    reason == "machine_offline" ? ticketsText(ui + "machineReconnect") : ticketsText(ui + "machineAccess")
  }

  /// One row of the chip's history: "14:32 · CTO started work · by Alice".
  static func historyLine(_ entry: ChatValue) -> String {
    let who = entry["delegatedOwner"] == .null ? entry["agentName"].text : delegatedName(entry["delegatedOwner"])
    let byName = entry["byDelegatedOwner"] == .null ? entry["byName"].text : delegatedName(entry["byDelegatedOwner"])
    let by = entry["byName"].text.isEmpty ? "" : ticketsText(ui + "history.by", ["name": byName])
    return ticketsText(ui + "history.line", [
      "time": ticketClock(entry["at"].text), "what": who + " " + historyPhrase(entry), "by": by,
    ])
  }

  /// "Last woken 14:32 by a comment". The wake limit is always null now, so no count follows.
  static func wakeLine(_ record: ChatValue) -> String? {
    guard !record["lastWakeAt"].text.isEmpty, !record["lastWakeReason"].text.isEmpty else { return nil }
    return ticketsText(ui + "lastWoken", [
      "time": ticketClock(record["lastWakeAt"].text), "reason": wakeReason(record["lastWakeReason"].text),
    ])
  }

  /// "Checking back at 14:35 — waiting for CI": the agent's pending reminder.
  static func reminderLine(_ record: ChatValue) -> String? {
    guard record["pendingReminder"] != .null else { return nil }
    return ticketsText(ui + "checkingBack", [
      "time": ticketClock(record["pendingReminder"]["dueAt"].text), "note": record["pendingReminder"]["note"].text,
    ])
  }

  /// A question pauses quiet wakes until a person answers.
  static func questionLine(_ record: ChatValue) -> String? {
    guard !record["awaitingAnswerAt"].text.isEmpty else { return nil }
    return ticketsText(ui + "waitingAnswer", ["time": ticketClock(record["awaitingAnswerAt"].text)])
  }

  /// The skip reasons a refused move back is told of.
  private static let reentrySkipReasons: Set<String> = [
    "agent_origin", "token_origin", "source_origin", "system_origin", "not_board_editor",
  ]

  /// A move that started or resumed nothing, and why.
  static func skipSentence(_ reason: String, reentry: Bool) -> String {
    let again = reentry && reentrySkipReasons.contains(reason) ? "reentry." : "skipped."
    return ticketsText("triggers.ticket.delivery." + again + reason)
  }

  /// An assignment rule that no longer starts anything, said beside its name.
  static func inactiveRuleLabel(_ rule: ChatValue) -> String {
    let key = "triggers."
    if rule["removed"].yes { return ticketsText(key + "detail.ticketTriggerRemoved") }
    switch rule["status"].text {
    case "error": return ticketsText(key + "status.error")
    case "needs_reauthorization": return ticketsText(key + "status.needsReauthorization")
    default: return ticketsText(key + "status.paused")
    }
  }

  /// What the dot on a card says: "{{agent}} · {{status}}{{reason}}".
  static func cardLabel(_ work: ChatValue) -> String {
    let why = reason(work["stateReason"].text).map { " — " + $0 } ?? ""
    return ticketsText(ui + "cardLabel", [
      "agent": work["agentName"].text, "status": status(work["status"].text), "reason": why,
    ])
  }
}
