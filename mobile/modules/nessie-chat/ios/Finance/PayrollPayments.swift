import NessieUI
import SwiftUI

private func activePayBatches(_ run: ChatValue) -> [String: ChatValue] {
  var result = [String: ChatValue]()
  for batch in run["payments"]["batches"].items where !batch["undone"].yes {
    for id in batch["entryIds"].items { result[id.text] = batch }
  }
  return result
}

func paySummary(_ run: ChatValue) -> String {
  let due = run["entries"].items.filter { PayrollAmount.direction($0) != "paymentNone" }
  if due.isEmpty { return payrollCopy("paymentNone") }
  let active = activePayBatches(run)
  let completed = due.filter { active[$0.id] != nil }.count
  let days = Set(active.values.map { $0["paidOn"].text })
  if completed == due.count {
    if days.count == 1, let day = days.first { return payrollCopy("paymentMarked", ["date": financeDate(day)]) }
    return payrollCopy("paymentPaid")
  }
  return payrollCopy("paymentProgress", ["count": String(completed), "total": String(due.count)])
}

struct PayrollPayments: View {
  let scope: PayrollScope
  @State private var selected = Set<String>()
  @State private var version: Int?
  @State private var expanded: String?
  private var run: ChatValue { scope.run }
  private var payments: ChatValue { run["payments"] }
  private var canMark: Bool { payments["version"] != .null && scope.book.allows("markPaid") }

  var body: some View {
    if !scope.finished {
      NessieNotice(payrollCopy("paymentsProvisional")).nessiePageMargin()
    } else {
      let active = activePayBatches(run)
      let entries = run["entries"].items
      let eligible = entries.filter { PayrollAmount.direction($0) != "paymentNone" && active[$0.id] == nil }
      let positive = eligible.filter { PayrollAmount.direction($0) == "paymentDue" }
      let choosing = canMark && version != nil && version == payments["version"].count
      NessieSection(payrollCopy("payments")) {
        NessieNotice(payrollCopy("paymentsHelp"))
        NessieNotice(paySummary(run))
        if canMark && version == nil && !eligible.isEmpty {
          NessieButton(payrollCopy(positive.isEmpty ? "markRecovered" : "markPaid"), variant: .primary) {
            selected = Set((positive.isEmpty ? eligible : positive).map(\.id))
            version = payments["version"].count
          }
        }
        if entries.isEmpty { NessieEmptyState(payrollCopy("noEntries")) }
      }
      ForEach(entries, id: \.id) { row in
        entry(row, active[row.id] ?? .null, choosing)
      }
      NessieNotice(payrollCopy("paymentAuthorityHelp")).nessiePageMargin()
      if version != nil {
        NessieSection {
          if choosing {
            let rows = eligible.filter { selected.contains($0.id) }
            PayrollPaidForm(scope: scope, rows: rows, close: close)
          } else { NessieNotice(payrollCopy("changed")) }
          NessieButton(payrollCopy("cancel"), action: close)
        }.financeUnsaved(choosing && !selected.isEmpty && selected != preselected(eligible))
      }
      PayrollPaymentHistory(scope: scope, allowUndo: true)
    }
  }

  /// What "mark paid" ticks by itself, so leaving an untouched selection asks nothing.
  private func preselected(_ eligible: [ChatValue]) -> Set<String> {
    let positive = eligible.filter { PayrollAmount.direction($0) == "paymentDue" }
    return Set((positive.isEmpty ? eligible : positive).map(\.id))
  }

  private func close() {
    version = nil
    selected = []
  }

  private func entry(_ row: ChatValue, _ batch: ChatValue, _ choosing: Bool) -> some View {
    let direction = PayrollAmount.direction(row)
    let paid = direction == "paymentRecovery" ? "paymentRecovered" : "paymentMarked"
    let date = financeDate(batch["paidOn"].text)
    let status = batch == .null ? payrollCopy(direction) : payrollCopy(paid, ["date": date])
    return NessieSection {
      if choosing && batch == .null && direction != "paymentNone" {
        let title = payrollCopy("paymentSelectPerson", ["number": payName(row)])
        NessieSwitchRow(title, isOn: Binding(get: { selected.contains(row.id) }, set: { checked in
          if checked { selected.insert(row.id) } else { selected.remove(row.id) }
        }))
      }
      NessieListRow(payName(row), subtitle: status, accessory: .chevron) {
        expanded = expanded == row.id ? nil : row.id
      }
      NessieValueRow(payrollCopy("net"), value: scope.money(row["net"].text))
      if expanded == row.id {
        NessieValueRow(payrollCopy("source"), value: row["sourceReference"].text)
        PayrollBatchDetails(row: batch)
      }
    }
  }
}

private struct PayrollPaidForm: View {
  let scope: PayrollScope
  let rows: [ChatValue]
  let close: () -> Void
  @State private var date: String?
  @State private var account = ""
  @State private var reference = ""
  private var payments: ChatValue { scope.run["payments"] }
  private var today: String {
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.timeZone = TimeZone(identifier: payments["reportingTimezone"].text) ?? TimeZone(secondsFromGMT: 0)
    format.dateFormat = "yyyy-MM-dd"
    return format.string(from: Date())
  }
  private var paidOn: String { date ?? today }
  private var ready: Bool {
    !rows.isEmpty && !paidOn.isEmpty && paidOn <= today && validSetupText(account)
      && validSetupText(reference, required: false)
  }

  var body: some View {
    NessieNotice(payrollCopy("paymentConfirmCount", ["count": String(rows.count)]))
    let day = Binding(get: { paidOn }, set: { date = $0 })
    FinanceDayInput(label: payrollCopy("paymentDate"), value: day, required: true)
    payField("paymentFrom", $account)
    payField("paymentReference", $reference, required: false)
    NessieNotice(payrollCopy("paymentReferenceHelp"))
    ForEach(["paymentDue", "paymentRecovery"], id: \.self) { direction in
      let group = rows.filter { PayrollAmount.direction($0) == direction }
      if !group.isEmpty {
        let total = group.compactMap { PayrollAmount.number($0["net"].text) }.reduce(Decimal.zero, +)
        let formatted = scope.money(NSDecimalNumber(decimal: abs(total)).stringValue)
        NessieValueRow(payrollCopy(direction), value: formatted)
        if ready {
          let title = direction == "paymentDue" ? "paymentConfirmPaid" : "paymentConfirmRecovery"
          NessieNotice(payrollCopy(title, ["count": String(group.count), "amount": formatted,
                                           "date": financeDate(paidOn), "account": account]))
        }
      }
    }
    NessieButton(payrollCopy("paymentSave"), variant: .primary) {
      guard ready else { return }
      var command = scope.target("markPaid")
      command["paymentVersion"] = payments["version"].count
      command["entryIds"] = rows.map(\.id)
      command["paidOn"] = paidOn
      command["paidFrom"] = account.trimmingCharacters(in: .whitespaces)
      if !reference.isEmpty { command["reference"] = reference.trimmingCharacters(in: .whitespaces) }
      scope.save(command) { _ in close() }
    }.disabled(!ready)
      .financeUnsaved(!account.isEmpty || !reference.isEmpty || date != nil)
  }
}

private struct PayrollBatchDetails: View {
  let row: ChatValue

  var body: some View {
    if row["paidFrom"] != .null { NessieValueRow(payrollCopy("paymentFrom"), value: row["paidFrom"].text) }
    if row["reference"] != .null { NessieValueRow(payrollCopy("paymentReference"), value: row["reference"].text) }
    ForEach(["recorded", "undone"], id: \.self) { event in
      if row[event + "At"] != .null {
        let who = row[event + "By"].text
        let key = event == "recorded" ? "paymentRecordedBy" : "paymentUndoneBy"
        NessieNotice(payrollCopy(key, ["name": who.isEmpty ? payrollCopy("paymentStaff") : who,
                                       "date": financeInstant(row[event + "At"].text)]))
      }
    }
  }
}

struct PayrollPaymentHistory: View {
  let scope: PayrollScope
  let allowUndo: Bool
  @State private var batchID = ""
  @State private var version = 0
  @State private var reason = ""
  private var data: ChatValue { scope.run["payments"] }

  var body: some View {
    if data["version"] != .null {
      ForEach(data["batches"].items, id: \.id) { row in
        NessieSection(payrollCopy("paymentHistory")) {
          let date = financeDate(row["paidOn"].text)
          let count = String(row["entryIds"].items.count)
          NessieValueRow(payrollCopy("paymentDate"), value: date)
          PayrollBatchDetails(row: row)
          if row["undone"].yes {
            NessieValueRow(payrollCopy("paymentUndone"), value: row["undoReason"].text)
          } else {
            NessieNotice(payrollCopy("paymentConfirmCount", ["count": count]))
            if allowUndo && scope.finished && scope.book.allows("undoPayment") {
              undo(row, date: date, count: count)
            }
          }
        }
      }
    }
  }

  @ViewBuilder private func undo(_ row: ChatValue, date: String, count: String) -> some View {
    if batchID == row.id {
      if version == data["version"].count {
        NessieNotice(payrollCopy("paymentUndoHelp", ["date": date, "count": count]))
        payField("paymentUndoReason", $reason).financeUnsaved(!reason.isEmpty)
        NessieButton(payrollCopy("paymentUndo")) {
          var command = scope.target("undoPayment")
          command["batchId"] = row.id
          command["paymentVersion"] = version
          command["reason"] = reason.trimmingCharacters(in: .whitespaces)
          scope.save(command) { _ in batchID = "" }
        }.disabled(!validSetupText(reason, limit: 250))
      } else { NessieNotice(payrollCopy("changed")) }
      NessieButton(payrollCopy("cancel")) { batchID = "" }
    } else {
      NessieButton(payrollCopy("paymentUndo")) {
        batchID = row.id
        version = data["version"].count
        reason = ""
      }
    }
  }
}
