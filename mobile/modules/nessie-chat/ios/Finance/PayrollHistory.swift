import NessieUI
import SwiftUI

struct PayrollTotals: View {
  let scope: PayrollScope
  private var entries: [ChatValue] { scope.run["entries"].items }

  var body: some View {
    let groups = Dictionary(grouping: entries) { $0["departmentId"].text }
    table(payrollCopy("totals"), entries)
    ForEach(groups.keys.sorted(), id: \.self) { key in
      let rows = groups[key] ?? []
      let name = rows.first?["departmentName"].text ?? ""
      table(name.isEmpty ? payrollCopy("unassigned") : name, rows)
    }
  }

  private func table(_ title: String, _ rows: [ChatValue]) -> some View {
    let totals = PayrollAmount.totals(rows) ?? []
    return NessieSection(title) {
      if rows.isEmpty { NessieEmptyState(payrollCopy("noEntries")) }
      ForEach(totals.indices, id: \.self) { index in
        let row = totals[index]
        let label = [payrollCopy(row.kind), row.label].filter { !$0.isEmpty }.joined(separator: " · ")
        NessieValueRow(label, value: scope.money(NSDecimalNumber(decimal: row.value).stringValue))
      }
    }
  }
}

struct PayrollHistory: View {
  let scope: PayrollScope
  let changes: Bool
  private var run: ChatValue { scope.run }
  private var events: [ChatValue] { run["participationHistory"].items.reversed() }
  private var papers: [ChatValue] { run["paperDownloads"].items }
  private var differences: [ChatValue] { run["differences"].items }

  var body: some View {
    if changes && (!differences.isEmpty || events.isEmpty) {
      let rule = payrollCopy("differenceRule", ["percent": String(run["differencePercent"].count)])
      NessieSection(payrollCopy("changes")) {
        NessieNotice(rule)
        if differences.isEmpty { NessieEmptyState(payrollCopy("noDifferences")) }
      }
      ForEach(differences, id: \.self) { difference($0) }
    }
    if !changes {
      ForEach(papers, id: \.id) { row in
        let date = financeInstant(row["at"].text)
        NessieNotice(financeCopy("cashReports.payrollDownloaded", ["date": date])).nessiePageMargin()
      }
    }
    ForEach(events, id: \.self) { event($0) }
    if !changes {
      PayrollPaymentHistory(scope: scope, allowUndo: false)
      if scope.book.allows("entry") {
        if scope.session.defaultBooks {
          PayrollImportHistory(scope: scope, hours: false)
          PayrollImportHistory(scope: scope, hours: true)
        }
      } else if papers.isEmpty && events.isEmpty { NessieNotice(payrollCopy("denied")).nessiePageMargin() }
    }
  }

  private func difference(_ row: ChatValue) -> some View {
    let id = row["employeeId"].text
    let person = scope.person("entries", id)
    let prior = financeDate(row["previousEndOn"].text) + " · " + scope.money(row["previousNet"].text)
    let items = row["added"].items.map { "+ " + $0.text } + row["removed"].items.map { "− " + $0.text }
    return NessieSection {
      NessieListRow(payName(person), accessory: .chevron) { scope.open(scope.worker(id)) }
      NessieValueRow(payrollCopy("previousPay"), value: prior)
      NessieValueRow(payrollCopy("net"), value: scope.money(person["net"].text))
      NessieValueRow(payrollCopy("difference"), value: scope.money(row["difference"].text))
      if !items.isEmpty { NessieValueRow(payrollCopy("item"), value: items.joined(separator: ", ")) }
    }
  }

  private func event(_ row: ChatValue) -> some View {
    NessieSection(payrollCopy("participationHistory")) {
      NessieValueRow(payName(row), value: payrollCopy(row["excluded"].yes ? "excluded" : "restored"))
      let review = row["reviewedPay"]
      if row["category"] != .null {
        let label = row["category"].text == "later" ? "payLater" : "notOwed"
        NessieNotice(payrollCopy(review == .null ? label : "payFullyCovered"))
      }
      NessieValueRow(payrollCopy("reason"), value: row["reason"].text)
      ReviewedPayslips(scope: scope, review: review)
      NessieNotice(payrollCopy("version", ["version": String(row["version"].count)]))
    }
  }
}
