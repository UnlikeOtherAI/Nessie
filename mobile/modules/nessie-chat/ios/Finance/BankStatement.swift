import NessieUI
import SwiftUI

struct BankStatement: View {
  let scope: BankScope
  @State private var decision = ""
  @State private var revision = 0
  @State private var date = ""
  @State private var amount = ""
  @State private var reason = ""
  private var row: ChatValue { scope.row }
  private var item: ChatValue { row["statement"] }

  var body: some View {
    NessieSection(item["filename"].text.isEmpty ? bankCopy("pasted") : item["filename"].text) {
      NessieValueRow(cashCopy("account"), value: row["account"].text)
      NessieValueRow(cashCopy("status"), value: bankCopy(item["closed"].yes ? "closed" : "open"))
      NessieValueRow(bankCopy("endDate"), value: financeDate(item["endDate"].text))
      ForEach(["closingAmount", "recordedBalance", "difference"], id: \.self) { key in
        NessieValueRow(bankCopy(key), value: financeAmount(row, amount: item[key].text))
      }
      ForEach(["unmatched", "unmatchedEntries"], id: \.self) { key in
        NessieValueRow(bankCopy(key), value: String(item[key].count))
      }
      NessieNotice(bankCopy("importedOn", ["date": financeInstant(item["importedOn"].text)]))
      if !item["filename"].text.isEmpty {
        FinanceDownload(session: scope.session, title: bankCopy("download"), name: "statement-" + item.id + ".csv",
                        path: "cash/statements/" + item.id + "/original", current: scope.current)
      }
      ForEach(["unmatched", "matched"], id: \.self) { tab in
        NessieListRow(bankCopy("statementLines." + tab), accessory: .chevron) {
          scope.open(scope.path(tab, statement: item.id))
        }
      }
    }
    if scope.write {
      NessieSection {
        if decision.isEmpty { actions } else { editor }
      }
    }
    history
  }

  @ViewBuilder private var actions: some View {
    if item["closed"].yes {
      if item["canReopen"].yes { action("reopen") } else { NessieNotice(bankCopy("reopenOrder")) }
    } else {
      if item["canClose"].yes { action("close") } else { NessieNotice(bankCopy("finishConditions")) }
      action("correct")
    }
  }

  private func action(_ name: String) -> some View {
    NessieButton(bankCopy("action." + name), fullWidth: true) {
      guard scope.current() else { return }
      decision = name
      revision = item["revision"].count
      date = item["endDate"].text
      amount = item["closingAmount"].text
      reason = ""
    }
  }

  @ViewBuilder private var editor: some View {
    let text = bankCopy("actionHelp." + decision, ["date": financeDate(date)])
    NessieNotice(text, title: bankCopy("action." + decision))
    if stale {
      NessieNotice(cashCopy("conflict"), tone: .warning)
    } else {
      if decision == "correct" {
        FinanceDayInput(label: bankCopy("endDate"), value: $date, required: true)
        NessieFormField(bankCopy("closingAmount"), isRequired: true) {
          NessieTextField(bankCopy("closingAmount"), text: $amount)
        }
      }
      if decision != "close" {
        NessieFormField(bankCopy("reason"), isRequired: true) { NessieTextField(bankCopy("reason"), text: $reason) }
      }
      CashSave(session: scope.session, title: bankCopy("action." + decision), command: command,
               current: scope.current) { _ in scope.refresh() }
    }
    NessieButton(financeCopy("cancel")) { decision = "" }
      .financeUnsaved(!reason.isEmpty
        || decision == "correct" && (date != item["endDate"].text || amount != item["closingAmount"].text))
  }

  private var stale: Bool {
    revision != item["revision"].count || (decision == "close" && !item["canClose"].yes)
      || (decision == "reopen" && !item["canReopen"].yes) || (decision == "correct" && item["closed"].yes)
  }

  private var command: [String: Any]? {
    let action = "statement" + decision.capitalized
    var result: [String: Any] = ["action": action, "statementId": item.id, "expectedRevision": revision]
    if decision != "close" {
      let text = reason.trimmingCharacters(in: .whitespacesAndNewlines)
      guard (1...240).contains(text.utf16.count) else { return nil }
      result["reason"] = text
    }
    if decision == "correct" {
      guard LedgerAddress.day(date), let scale = financeScales[row["currency"].text],
        let value = financeDecimal(amount, scale: scale, signed: true) else { return nil }
      result["closingAmount"] = value
      result["endDate"] = date
    }
    return result
  }

  private var history: some View {
    let rows = item["history"].items
    return NessieSection(bankCopy("history")) {
      if rows.isEmpty { NessieNotice(bankCopy("empty.history")) }
      ForEach(rows, id: \.self) { event in
        let old = event["previousEndDate"].text
        let prior = old.isEmpty ? "" : financeDate(old) + " · " + financeAmount(row,
          amount: event["previousClosingAmount"].text) + " → "
        let balance = financeAmount(row, amount: event["closingAmount"].text)
        NessieListRow(bankCopy(event["action"].text), subtitle: financeInstant(event["at"].text))
        NessieValueRow(bankCopy("closingAmount"), value: prior + financeDate(event["endDate"].text) + " · " + balance)
        NessieValueRow(bankCopy("recordedBalance"), value: financeAmount(row, amount: event["recordedBalance"].text))
        if event["reason"] != .null { NessieValueRow(bankCopy("reason"), value: event["reason"].text) }
      }
    }
  }
}
