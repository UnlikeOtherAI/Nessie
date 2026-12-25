import NessieUI
import SwiftUI

struct CashPlanEditor: View {
  let session: FinanceSession
  let address: CashPlanAddress
  let row: ChatValue
  let valid: () -> Bool
  let refresh: () -> Void
  @State private var draft: CashPlanDraft
  @State private var start: CashPlanDraft
  private var action: String { draft.action }

  init(session: FinanceSession, address: CashPlanAddress, action: String, row: ChatValue,
       account: ChatValue, valid: @escaping () -> Bool, refresh: @escaping () -> Void) {
    self.session = session
    self.address = address
    self.row = row
    self.valid = valid
    self.refresh = refresh
    let today = DateFormatter.financeDay.string(from: Date())
    let plan = CashPlanDraft(action: action, row: row, today: today, account: account)
    _draft = State(initialValue: plan)
    _start = State(initialValue: plan)
  }

  var body: some View {
    if draft.fresh(row) {
      NessieSection(planAction(action)) {
        if row != .null { NessieValueRow(row["title"].text, value: row["nextDate"].text) }
        if let help { NessieNotice(cashCopy(help)) }
        if draft.financial {
          if draft.template || action == "schedule" { kind }
          if draft.template {
            NessieFormField(cashCopy("name"), isRequired: true) {
              NessieTextField(cashCopy("name"), text: Binding(get: { draft.entry.values["name"] ?? "" },
                                                             set: { draft.entry.values["name"] = $0 }))
            }
          }
          CashEditorFields(session: session, draft: $draft.entry, mode: CashEditorMode(action: action),
                           allowed: valid, changed: {})
          if draft.recurring { recurrence }
        } else if action == "resumeSchedule", row["nextDate"].text < row["schedule"]["today"].text {
          picker("schedule.missed", $draft.missed, [("review", "schedule.review"), ("skip", "schedule.skipMissed")])
        }
        let label = action == "use" ? planAction(draft.entry.action) : planAction(action)
        CashSave(session: session, title: label, command: draft.command, current: valid, saved: saved)
      }.financeUnsaved(draft != start)
    } else { NessieErrorState(cashCopy("conflict"), retry: refresh) }
  }

  private var kind: some View {
    let options = draft.template ? ["income", "expense", "transfer"] : ["entry", "transfer"]
    let binding = Binding(get: { draft.kind }, set: { draft.changeKind($0) })
    return picker(draft.template ? "templateKind" : "scheduleKind", binding, options.map { ($0, "template." + $0) })
  }

  private var help: String? {
    let help = ["schedule": "manualHelp", "editSchedule": "editHelp", "postScheduled": "postHelp",
                "stopSchedule": "cancelHelp", "skipSchedule": "skipHelp", "pauseSchedule": "pauseHelp",
                "resumeSchedule": "resumeHelp"]
    return action == "archiveTemplate" ? "template.archiveHelp" : help[action].map { "schedule." + $0 }
  }

  private func picker(_ key: String, _ binding: Binding<String>, _ values: [(String, String)]) -> some View {
    NessieFormField(cashCopy(key), isRequired: true) {
      NessieSelect(cashCopy("choose"), selection: binding, options: values.map { NessieOption($0.0, cashCopy($0.1)) })
    }
  }

  @ViewBuilder private var recurrence: some View {
    picker("unit", $draft.cadence.unit, CashCadence.units.map { ($0, $0) })
    NessieFormField(cashCopy("interval"), isRequired: true) {
      NessieTextField(cashCopy("interval"), text: $draft.cadence.interval).keyboardType(.numberPad)
    }
    if ["month", "year"].contains(draft.cadence.unit) {
      picker("schedule.shortMonth", $draft.cadence.shortMonth,
             [("lastDay", "schedule.lastDay"), ("skip", "schedule.skipShortMonth")])
    }
    NessieFormField(cashCopy("schedule.timeZone"), isRequired: true) {
      NessieTextField(cashCopy("schedule.timeZone"), text: $draft.cadence.zone)
        .textInputAutocapitalization(.never).autocorrectionDisabled()
    }
    NessieNotice(cashCopy("schedule.timeZoneHint"))
    picker("schedule.endRule", $draft.cadence.end, [("never", "schedule.neverEnd"), ("date", "schedule.endByDate"),
                                                     ("count", "schedule.endByCount")])
    if draft.cadence.end == "date" {
      FinanceDayInput(label: cashCopy("endsOn"), value: $draft.cadence.until, required: true)
    } else if draft.cadence.end == "count" {
      NessieFormField(cashCopy("count"), isRequired: true) {
        NessieTextField(cashCopy("count"), text: $draft.cadence.count).keyboardType(.numberPad)
      }
    }
    let dates = draft.cadence.preview(draft.entry.values["date"] ?? "", original: row)
    if !dates.isEmpty { NessieValueRow(cashCopy("schedule.occurrences"), value: dates.joined(separator: " · ")) }
  }

  private func saved(_ id: String) {
    let root = CashPlanAddress.root
    switch action {
    case "use": session.open(root + "transactions/" + id)
    case "createTemplate": session.open(root + "templates/" + id)
    case "archiveTemplate": session.open(root + "templates")
    case "schedule": session.open(root + "schedules/" + id)
    default: session.open(address.path)
    }
  }
}
