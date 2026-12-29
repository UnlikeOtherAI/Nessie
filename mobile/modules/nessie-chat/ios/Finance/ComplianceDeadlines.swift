import NessieUI
import SwiftUI

private func reminders(_ row: ChatValue) -> String {
  row["reminderDaysBefore"].items.map { String($0.count) }.joined(separator: ", ")
}

struct ComplianceDeadlines: View {
  let scope: ComplianceScope
  @State private var editing = ""

  var body: some View {
    let items = scope.read.dashboard["obligations"].items.sorted { $0["dueDate"].text < $1["dueDate"].text }
    NessieSection {
      NessieNotice(complianceCopy("deadlines.intro"))
      if !scope.rows.isEmpty {
        NessieButton(complianceCopy("actions.addDeadline")) { editing = "new" }
      }
      if items.isEmpty { NessieEmptyState(complianceCopy("deadlines.emptyMobile")) }
    }
    if editing == "new" {
      DeadlineForm(scope: scope, row: .null) { editing = "" }
    }
    ForEach(items, id: \.id) { row in
      NessieSection(row["title"].text) {
        detail(row)
        if !["submitted", "dismissed"].contains(row["status"].text) {
          NessieButton(complianceCopy("actions.markSubmitted")) {
            scope.send("compliance/obligations/" + row.id, ["status": "submitted"], "deadlineUpdated", method: "PATCH")
          }
        }
        if row["status"].text == "submitted" {
          NessieButton(complianceCopy("actions.markNotSubmitted")) {
            scope.send("compliance/obligations/" + row.id, ["status": "upcoming"], "deadlineUpdated", method: "PATCH")
          }
        }
        NessieButton(complianceCopy("actions.adjust")) { editing = row.id }
      }
      if editing == row.id {
        DeadlineForm(scope: scope, row: row) { editing = "" }.id(row["updatedAt"].text)
      }
    }
  }

  private func countdown(_ row: ChatValue) -> String {
    let status = row["status"].text
    if status == "submitted" || status == "dismissed" { return complianceCopy("status." + status) }
    let count = row["daysRemaining"].count
    if count == 0 { return complianceCopy("countdown.today") }
    return complianceCopy(count < 0 ? "countdown.overdue" : "countdown.daysLeft",
                          ["count": String(count.magnitude)])
  }

  /// The authority's own name for the file, as the web's pill reads it.
  private func format(_ row: ChatValue) -> String {
    let code = row["exportFormat"].text
    let dialect = row["exportDialect"].text
    if dialect.isEmpty { return complianceCopy("formats." + code) }
    return dialect.uppercased().contains(code.uppercased()) ? dialect : dialect + " " + code.uppercased()
  }

  @ViewBuilder private func detail(_ row: ChatValue) -> some View {
    let due = row["dueDate"].text
    let statutory = row["statutoryDueDate"].text
    let days = reminders(row)
    let adjustment = row["adjustedBy"].text
    NessieValueRow(row["entityName"].text, value: countdown(row))
    NessieValueRow(row["authority"].text, value: format(row))
    if due == statutory {
      NessieNotice(complianceCopy("deadlines.dueOn", ["due": financeDate(due)]))
    } else {
      NessieNotice(complianceCopy("deadlines.adjustedFrom", [
        "due": financeDate(due), "statutory": financeDate(statutory),
        "by": adjustment.isEmpty ? "" : complianceCopy("adjustedBy." + adjustment)
      ]))
    }
    let description = days.isEmpty ? complianceCopy("deadlines.noReminders") : days
    NessieNotice(complianceCopy("deadlines.remindersList", ["days": description]))
    if !row["adjustmentReason"].text.isEmpty { NessieNotice(row["adjustmentReason"].text) }
    if !row["notes"].text.isEmpty { NessieNotice(row["notes"].text) }
  }
}

private struct DeadlineForm: View {
  let scope: ComplianceScope
  let row: ChatValue
  let cancel: () -> Void
  @State private var values = [String: String]()
  @State private var due = ""
  @State private var entity = ""
  @State private var issue = ""
  @State private var start: [String: String]?
  private var typed: [String: String] { values.merging(["due": due, "entity": entity]) { _, new in new } }
  private var creating: Bool { row == .null }
  private let categories = [
    "vat", "vat_ledger", "ec_sales", "intrastat", "einvoice", "cit", "cit_advance", "annual_accounts",
    "confirmation_statement", "beneficial_owner", "payroll", "payroll_annual", "saft_export", "dac8", "other"
  ]

  var body: some View {
    NessieSection(complianceCopy(creating ? "deadlines.addTitle" : "actions.adjust")) {
      if creating {
        ComplianceEntityPicker(scope: scope, entity: $entity)
        ComplianceField(name: "title", values: $values, required: true)
        ComplianceField(name: "authority", values: $values, required: true)
      }
      FinanceDayInput(label: complianceCopy("fields.dueDate"), value: $due, required: true)
      if creating {
        ComplianceField(name: "category", values: $values, choices: categories, group: "categories")
        ComplianceField(name: "exportFormat", values: $values,
                        choices: ["xml", "json", "csv", "txt", "sie4", "xbrl", "pdf", "portal", "none"],
                        group: "formats")
        ComplianceField(name: "cadence", values: $values,
                        choices: ["one_off", "monthly", "quarterly", "annual", "real_time", "event_driven"],
                        group: "cadences")
        ComplianceField(name: "exportDialect", values: $values)
      }
      ComplianceField(name: "reminders", values: $values)
      ComplianceField(name: creating ? "notes" : "adjustmentReason", values: $values)
      if !issue.isEmpty { NessieNotice(financeCopy(issue), tone: .warning) }
      NessieButton(complianceCopy(creating ? "actions.saveDeadline" : "actions.saveAdjustment"),
                   variant: .primary, action: save)
      NessieButton(financeCopy("cancel"), action: cancel)
    }.financeUnsaved(start.map { $0 != typed } ?? false)
    .onAppear {
      guard values.isEmpty else { return }
      let filled = ["category": "other", "exportFormat": "portal", "cadence": "one_off",
                "reminders": creating ? "30, 14, 7, 3, 1" : reminders(row),
                "adjustmentReason": row["adjustmentReason"].text]
      let day = creating ? scope.read.dashboard["asOfDate"].text : row["dueDate"].text
      values = filled
      entity = scope.initial
      due = day
      start = filled.merging(["due": day, "entity": scope.initial]) { _, new in new }
    }
  }

  private func save() {
    issue = ""
    let fields = values.mapValues { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
    guard LedgerAddress.day(due) else { issue = "compliance.validation.invalidDate"; return }
    guard let days = complianceDays(fields["reminders"] ?? "") else {
      issue = "compliance.validation.invalidReminders"
      return
    }
    var input: [String: Any] = ["dueDate": due, "reminderDaysBefore": days]
    if creating {
      guard scope.rows.contains(where: { $0.id == entity }), let title = fields["title"],
        let authority = fields["authority"], (1...160).contains(title.utf16.count),
        (1...120).contains(authority.utf16.count) else { issue = "compliance.validation.requiredFields"; return }
      input["entityId"] = entity
      input["source"] = "manual"
      input["periodKey"] = "custom"
      for key in ["title", "authority", "category", "exportFormat", "cadence", "exportDialect", "notes"] {
        if let text = fields[key], !text.isEmpty { input[key] = text }
      }
      scope.send("compliance/obligations", input, "deadlineCreated") { issue = $0 }
    } else {
      input["adjustedBy"] = "manual"
      let reason = fields["adjustmentReason"] ?? ""
      input["adjustmentReason"] = reason.isEmpty ? NSNull() : reason as Any
      scope.send("compliance/obligations/" + row.id, input, "deadlineUpdated", method: "PATCH") { issue = $0 }
    }
  }
}
