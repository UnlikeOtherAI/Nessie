import NessieUI
import SwiftUI

func payrollTitle(_ row: ChatValue) -> String {
  (row["correctsPeriodId"] == .null ? "" : payrollCopy("correction") + " ") + payPeriod(row)
}

struct PayrollTabs: View {
  let scope: PayrollScope
  let path: String
  let keys: [String]
  let selected: String
  var counts = [String: Int]()
  @Environment(\.financeLeave) private var leave

  var body: some View {
    let tabs = keys.map { name in
      let count = counts[name] ?? 0
      return NessieTab(name, payrollCopy(name) + (count > 0 ? " (\(count))" : ""))
    }
    NessieTabStrip(selection: Binding(get: { selected }, set: {
      let next = $0
      let move = { if next != selected { scope.open(path + "?tab=" + next) } }
      if let leave { leave.go(move) } else { move() }
    }), tabs: tabs)
  }
}

struct PayrollRuns: View {
  let scope: PayrollScope
  private var runs: [ChatValue] { scope.home["periods"].items }
  private var employers: [ChatValue] { scope.book.employers }
  private var multiple: Bool { Set(runs.map { $0["employerId"] }).count > 1 }
  private var add: Bool { scope.book.allows("period") }
  private var deferred: [ChatValue] { scope.home["deferredPeople"].items }
  private var missing: [ChatValue] { scope.book.people.filter { $0["terms"].items.isEmpty } }

  var body: some View {
    if add && employers.isEmpty && runs.isEmpty {
      NessieSection { PayrollEmployer(scope: scope, selected: .constant("")) }
    } else {
      let tab = scope.session.route.params["tab"] ?? "runs"
      let queue = runs.filter { ["approve", "finish"].contains($0["attention"].text) }
      let count = queue.count + missing.count + deferred.count
      if add {
        NessieSection {
          NessieButton(payrollCopy("startRun"), variant: .primary) { scope.open(runsRoot + "/new") }
        }
      }
      PayrollTimeDoorway(scope: scope)
      PayrollTabs(scope: scope, path: staffRoot, keys: ["runs", "attention"], selected: tab,
                  counts: ["attention": count])
      if tab == "runs" {
        NessieSection {
          if runs.isEmpty { NessieEmptyState(payrollCopy("noRuns")) }
          ForEach(runs, id: \.id) { row in period(row, attention: false) }
        }
      } else {
        NessieSection {
          if count == 0 { NessieEmptyState(payrollCopy("noAttention")) }
          ForEach(queue, id: \.id) { row in period(row, attention: true) }
          ForEach(deferred, id: \.self) { row in
            NessieListRow(payName(row) + " · " + payPeriod(row), subtitle: payrollCopy("payLater"),
                          accessory: .chevron) {
              scope.open(runsRoot + "/" + row["periodId"].text + "/people/" + row["employeeId"].text)
            }
          }
          ForEach(missing, id: \.id) { row in
            NessieListRow(payName(row), subtitle: payrollCopy("needsTerms"), accessory: .chevron) {
              scope.open(peopleRoot + "/" + row.id)
            }
          }
        }
        PayrollInbox(scope: scope, person: nil)
      }
    }
  }

  private func period(_ row: ChatValue, attention: Bool) -> some View {
    let employer = employers.first { $0.id == row["employerId"].text }
    let company = multiple ? employer?["legalName"].text : nil
    let state = payrollCopy(row["status"].text) + " · " + financeDate(row["payOn"].text)
    let step = row["attention"].text == "approve" ? "attentionApprove" : "attentionFinish"
    let subtitle = [company, attention ? payrollCopy(step) : state].compactMap { $0 }.joined(separator: " · ")
    return NessieListRow(payrollTitle(row), subtitle: subtitle, accessory: .chevron) {
      scope.open(runsRoot + "/" + row.id)
    }
  }
}

struct PayrollStart: View {
  let scope: PayrollScope
  @State private var selected = ""

  var body: some View {
    let params = scope.session.route.params
    let original = scope.home["deferredPeople"].items.first {
      $0["periodId"].text == params["from"]?.lowercased() && $0["employeeId"].text == params["person"]?.lowercased()
    } ?? .null
    let rows = scope.book.employers
    let company = original == .null ? (rows.count == 1 ? rows[0].id : selected) : original["employerId"].text
    let employer = rows.first { $0.id == company }
    NessieSection(payrollCopy("startRun")) {
      if params["from"] != nil && (original == .null || employer == nil) {
        NessieNotice(payrollCopy("notFound"))
      } else if !scope.book.allows("period") {
        NessieNotice(payrollCopy("denied"))
      } else {
        if original == .null {
          PayrollEmployer(scope: scope, selected: $selected)
        } else {
          NessieValueRow(payrollCopy("employer"), value: employer?["legalName"].text ?? "")
          NessieValueRow(payrollCopy("payNumber"), value: payName(original))
        }
        if let employer {
          PayrollDates(scope: scope, employer: employer, original: original).id(company)
        }
      }
    }
  }
}

private struct PayrollDates: View {
  let scope: PayrollScope
  let employer: ChatValue
  let original: ChatValue
  @State private var inputs = [String: String]()
  private var deferred: Bool { original != .null }
  private var british: Bool { employer["country"].text == "GB" }

  private func field(_ name: String) -> Binding<String> {
    Binding(get: {
      if let value = inputs[name] { return value }
      if deferred { return original[name].text }
      return employer["nextPeriod"][name == "taxPayOn" ? "regularPayOn" : name].text
    }, set: { inputs[name] = $0 })
  }

  private var command: [String: Any]? {
    let start = field("startOn").wrappedValue
    let end = field("endOn").wrappedValue
    let pay = field("payOn").wrappedValue
    let tax = field("taxPayOn").wrappedValue
    let currency = field("currency").wrappedValue
    guard !start.isEmpty, end >= start, !pay.isEmpty, !british || !tax.isEmpty,
      financeScales[currency] != nil else { return nil }
    var result: [String: Any] = ["action": "period", "employerId": employer.id, "startOn": start,
                                 "endOn": end, "payOn": pay, "currency": currency]
    if british { result["taxPayOn"] = tax }
    if deferred {
      result["deferredFrom"] = ["periodId": original["periodId"].text, "employeeId": original["employeeId"].text]
    }
    return result
  }

  var body: some View {
    ForEach(["startOn", "endOn", "payOn"], id: \.self) { key in
      FinanceDayInput(label: payrollCopy(key), value: field(key), required: true).disabled(deferred && key != "payOn")
    }
    if british {
      FinanceDayInput(label: payrollCopy("taxPayOn"), value: field("taxPayOn"), required: true)
      NessieNotice(payrollCopy("taxPayHelp"))
    }
    let currencies = [NessieOption("", payrollCopy("choose"))] + financeCurrencies.map { NessieOption($0, $0) }
    paySelect("currency", field("currency"), currencies).disabled(deferred)
    NessieButton(payrollCopy("startRun"), variant: .primary) {
      if let command { scope.save(command) { scope.open(runsRoot + "/" + $0) } }
    }.disabled(command == nil)
      .financeUnsaved(!inputs.isEmpty)
  }
}
