import NessieUI
import SwiftUI

/// One trigger of a conversation's Triggers section, as the web's row reads it (`AgentTriggerRow.tsx`):
/// what it is, when it runs, how it stands and whether a run is going. A reader who cannot open the
/// trigger's page learns all of that here. `outcome` is how a spent one-off's run ended.
struct ConversationTriggerRow: View {
  @EnvironmentObject private var palette: ChatPalette
  let trigger: ChatValue
  /// What its runs are doing now, as the activity read answers. Nil before anything was read.
  var activity: ChatValue?
  /// Somebody who cannot change a trigger reads what it was told to do.
  var readOnly = false
  /// A private trigger among a team's says so. On a private agent every trigger is private.
  var marksPrivate = false
  /// A one-off that has run: its name, when it ran and how its run ended, and nothing more.
  var completed = false
  var open: (() -> Void)?
  /// An email trigger's mailbox, read by the list once, and the way to its settings.
  var mailboxes: TriggerMailboxes?
  var openMailbox: (String) -> Void = { _ in }

  private var managed: String? { ConversationTriggerFacts.managedName(trigger) }

  private var summary: String { ConversationTriggerFacts.summary(trigger, locale: chatLocale()) }

  /// A managed trigger is named by its source; another by its name, or by when it runs.
  private var title: String {
    if let managed { return managed }
    let name = trigger["name"].text
    return name.isEmpty ? summary : name
  }

  /// The mark of its kind. A ticket trigger that will start no work says so by its mark, as on the web.
  private var icon: NessieIconName {
    switch trigger["type"].text {
    case "document_changed": return .fileText
    case "event": return .announcements
    case "interval": return .refresh
    case "manual": return .pointer
    case "scheduled": return .clock
    case "ticket_changed": return .columns
    case "webhook": return .zap
    default: return .automations
    }
  }

  private var stopped: Bool {
    trigger["type"].text == "ticket_changed" && (!trigger["enabled"].yes || trigger["status"].text != "active")
  }

  /// When it runs next and when it last ran. A repository webhook says its source instead, as on the web.
  private var times: String {
    guard trigger["config"]["repositorySource"] == .null else { return "" }
    var parts: [String] = []
    if trigger["status"].text == "active", !trigger["nextRunAt"].text.isEmpty {
      parts.append(String(format: L("Next run: %@"), palette.relative(trigger["nextRunAt"].text)))
    }
    let last = trigger["lastFiredAt"].text
    if !last.isEmpty {
      parts.append(String(format: L("Last ran %@"), palette.relative(last)))
    } else if !ConversationTriggerFacts.isWatch(trigger) {
      parts.append(L("It has not run yet."))
    }
    return parts.joined(separator: " · ")
  }

  /// The sentence that says why it stopped: for a schedule that failed, stopped, or lost its authority.
  private var health: String? {
    let status = trigger["status"].text
    guard status == "error" || status == "needs_reauthorization"
      || !trigger["scheduledFailures"]["lastError"].text.isEmpty else { return nil }
    return ConversationTriggerFacts.health(trigger)
  }

  @ViewBuilder private func pill(_ state: ConversationTriggerFacts.State) -> some View {
    NessiePill(state.label, tone: NessieTone(rawValue: state.tone.rawValue) ?? .neutral)
  }

  /// How it stands, in chips: its state, the runs that failed in a row, whose it is, and what a run is doing.
  /// A one-off that has ran needs no state: its outcome says how it ended.
  @ViewBuilder private var marks: some View {
    if !completed { pill(ConversationTriggerFacts.state(trigger)) }
    if !completed, let failures = ConversationTriggerFacts.failures(trigger) {
      Text(failures).nessieText(.captionStrong, .warningText)
    }
    if marksPrivate, trigger["visibility"].text == "private" {
      NessiePill(triggerWord("visibility.private"), tone: .neutral, icon: .lock)
    }
    if let activity, let running = ConversationTriggerFacts.runState(activity) { pill(running) }
  }

  var body: some View {
    let row = VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieRowLayout {
        NessieIcon(icon, size: .lg, role: stopped ? .dangerText : .inkSubtle)
      } content: {
        VStack(alignment: .leading, spacing: NessieSpace.s4) {
          Text(title).nessieText(.bodyStrong, .ink).multilineTextAlignment(.leading)
          ViewThatFits(in: .horizontal) {
            HStack(spacing: NessieSpace.s6) { marks }
            VStack(alignment: .leading, spacing: NessieSpace.s4) { marks }
          }
          if !completed {
            if managed == nil, summary != title {
              Text(summary).nessieText(.label, .inkMuted).multilineTextAlignment(.leading)
            }
            // What it does, in the words it was given: its description, or for somebody who cannot
            // change it, the instruction itself.
            let detail = readOnly ? trigger["config"]["prompt"].text : trigger["description"].text
            if !detail.isEmpty {
              Text(detail).nessieText(.label, .inkMuted).multilineTextAlignment(.leading)
            }
          }
          if !times.isEmpty { Text(times).nessieText(.caption, .inkSubtle) }
        }
      } trailing: {
        if open != nil { NessieIcon(.chevronRight, size: .sm, role: .inkSubtle) }
      }
      if let health { NessieNotice(health, tone: .danger).nessiePageMargin() }
    }
    VStack(alignment: .leading, spacing: NessieSpace.s0) {
      if let open {
        Button(action: open) { row }.buttonStyle(.nessiePressable)
      } else {
        row.accessibilityElement(children: .combine)
      }
      // Beside the pressable row, not inside it: the mailbox is its own press.
      if !completed, let mailboxes {
        ConversationTriggerMailbox(trigger: trigger, mailboxes: mailboxes, open: openMailbox)
      }
    }
  }
}
