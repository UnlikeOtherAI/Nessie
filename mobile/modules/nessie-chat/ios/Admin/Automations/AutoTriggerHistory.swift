import NessieUI
import SwiftUI

/// What each delivery of a trigger did, in words (`TriggerHistory.tsx`, `deliverySummary`).
enum AutoDelivery {
  private static let reentry: Set<String> = [
    "agent_origin", "token_origin", "source_origin", "system_origin", "not_board_editor"
  ]

  private static func word(_ key: String, or fallback: String) -> String { Auto.word(key, or: fallback) }

  static func status(_ status: String) -> String {
    word(Auto.adminKey("statusSentences.delivery." + status + ".label"), or: status)
  }

  static func source(_ source: String) -> String {
    let name = source.isEmpty || source == "explicit_human_start" ? "manual" : source
    return word(
      Auto.adminKey("statusSentences.deliverySource." + name), or: name.replacingOccurrences(of: "_", with: " "))
  }

  static func run(_ status: String) -> String {
    word(Auto.adminKey("statusSentences.run." + status + ".label"), or: status)
  }

  static func outcome(_ outcome: String) -> String {
    word(Auto.adminKey("triggers.intake." + outcome), or: adminText("triggers.intake.unavailable"))
  }

  static func feedback(_ payload: ChatValue) -> String? {
    if payload["kind"].text == "repositoryFeedback" { return Auto.filled(payload["status"].text) }
    let hint = payload["feedbackStatus"].text
    return ["observed", "partial", "unmatched"].contains(hint) ? hint : nil
  }

  static func feedbackWord(_ status: String) -> String {
    word(Auto.adminKey("triggers.repository.feedback." + status), or: status)
  }

  static func line(_ payload: ChatValue) -> String? {
    if payload["kind"].text == "standing_policy_refused" {
      let reason = payload["reason"].text
      return word(Auto.adminKey("triggers.ticket.delivery.machineRefusal." + reason), or: reason)
    }
    guard !payload["outcome"].text.isEmpty else { return nil }
    if !payload["event"].text.isEmpty { return event(payload) }
    if !payload["toVersionId"].text.isEmpty { return document(payload) }
    return payload["taskId"].text.isEmpty ? nil : ticket(payload)
  }

  private static func ticket(_ payload: ChatValue) -> String {
    let reason = payload["skipReason"].text
    if payload["outcome"].text == "skipped", !reason.isEmpty {
      let session = payload["session"]["status"].text
      if !session.isEmpty, reason == "no_longer_applies" {
        return word(Auto.adminKey("triggers.ticket.delivery.sessionSkip." + session), or: session)
      }
      if payload["reentry"].yes, reentry.contains(reason) {
        return word(Auto.adminKey("triggers.ticket.delivery.reentry." + reason), or: reason)
      }
      return word(Auto.adminKey("triggers.ticket.delivery.skipped." + reason), or: reason)
    }
    switch payload["outcome"].text {
    case "pickup": return adminText("triggers.ticket.delivery.pickup")
    case "reentry": return adminText("triggers.ticket.delivery.reentryWake")
    case "end": return adminText("triggers.ticket.delivery.end")
    default:
      let wake = payload["wakeReason"].text
      return adminText("triggers.ticket.delivery.follow", [
        "reason": wake.isEmpty ? adminText("triggers.ticket.delivery.aChange")
          : word(Auto.adminKey("triggers.ticket.delivery.wakeReasons." + wake), or: wake),
        "untrusted": payload["untrusted"].yes ? adminText("triggers.ticket.delivery.untrusted") : ""
      ])
    }
  }

  private static func document(_ payload: ChatValue) -> String {
    let reason = payload["skipReason"].text
    if payload["outcome"].text == "skipped", !reason.isEmpty {
      return word(Auto.adminKey("triggers.document.delivery.skipped." + reason), or: reason)
    }
    let (from, to) = (payload["fromVersionNumber"].count, payload["toVersionNumber"].count)
    let versions = from > 0
      ? adminText("triggers.document.delivery.versionRange", ["from": String(from), "to": String(to)])
      : adminText("triggers.document.delivery.version", ["version": String(to)])
    let saves = payload["versionsCoalesced"].count
    let words = [
      "versions": versions,
      "saves": saves > 1 ? adminText("triggers.document.delivery.coalesced", ["count": String(saves)]) : ""
    ]
    return payload["outcome"].text == "ticket_work" ? adminText("triggers.document.delivery.ticketWork", words)
      : adminText("triggers.document.delivery.agentReview", words)
  }

  private static func event(_ payload: ChatValue) -> String {
    let outcome = payload["outcome"].text
    guard outcome == "skipped" else {
      return word(Auto.adminKey("triggers.delivery." + outcome), or: outcome)
    }
    let reason = payload["skipReason"].text
    let event = AutoTriggerEvent.named(payload["event"].text)
    // The dispatcher's own cap, the same for every event.
    if reason == "wake_limit" {
      return adminText(
        "triggers.delivery.wakeLimit", ["subject": event?.subject ?? adminText("triggers.delivery.subject")])
    }
    if let own = event?.skip(reason) { return own }
    switch reason {
    case "agent_channel_access_lost": return adminText("triggers.health.agentChannelAccessLost")
    case "internal_event_authority_lost": return adminText("triggers.health.internalEventAuthorityLost")
    case "internal_event_config_invalid": return adminText("triggers.health.internalEventConfigInvalid")
    case "internal_event_scope_gone": return adminText("triggers.health.internalEventScopeGone")
    default: return reason
    }
  }

  // MARK: Rows

  static func rows(_ deliveries: [ChatValue], trigger: String, original: @escaping (String) -> Void) -> [AutoItem] {
    var items: [AutoItem] = []
    for delivery in deliveries {
      let id = "delivery-" + delivery.id
      let meta = Auto.stamp(delivery["createdAt"].text)
      let payload = delivery["payload"]
      guard delivery["source"].text != "untrusted" else {
        let record = payload["recordId"].text
        items.append(.row(
          id, Auto.joined([outcome(payload["outcome"].text), payload["category"].text]),
          detail: Auto.joined([
            delivery.id, record.isEmpty ? nil : adminText("triggers.intake.record", ["id": record])
          ], "\n"),
          meta: meta))
        if delivery["triggerId"].text == trigger {
          items.append(.button(id + "-original", adminText("triggers.intake.original")) { original(delivery.id) })
        }
        continue
      }
      items.append(row(id, delivery, meta))
    }
    return items
  }

  private static func row(_ id: String, _ delivery: ChatValue, _ meta: String) -> AutoItem {
    let payload = delivery["payload"]
    let told = line(payload)
    let seen = feedback(payload)
    let ran = delivery["runStatus"].text
    let status = delivery["status"].text
    let number = payload["number"].count
    let label = Auto.joined([
      seen == "partial" || seen == "unverified" ? nil : Self.status(status),
      ran.isEmpty || ran == "completed" ? nil : run(ran),
      delivery["source"].text == "repository-feedback" ? adminText("triggers.repository.name")
        : source(delivery["source"].text)
    ])
    let detail = Auto.joined([
      seen.map { (number > 0 ? "#" + String(number) + " · " : "") + feedbackWord($0) }, told,
      told != nil && status == "skipped" ? nil : delivery["errorMessage"].text
    ], "\n")
    return .row(id, label, detail: detail, meta: meta)
  }
}

/// What somebody outside sent, kept for a while so a person can check it (`Original`).
struct AutoOriginal: View {
  let session: AdminSession
  let trigger: String
  let delivery: String
  let close: () -> Void
  @StateObject private var query = AutoQuery()

  private var items: [AutoItem] {
    var items: [AutoItem] = []
    if query.pending {
      items.append(.loading("loading"))
    } else if let body = query.data?["body"].text {
      items.append(.notice("body", body))
    } else {
      items.append(.notice("expired", adminText("triggers.intake.expired")))
    }
    return items + [.button("close", adminText("common.close"), run: close)]
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) { AutoItems(items: items) }
      .privacySensitive()
      .task {
        await query.load(
          session, "/api/v1/workflows/triggers/" + Auto.segment(trigger) + "/history/" + Auto.segment(delivery)
            + "/evidence")
      }
  }
}
