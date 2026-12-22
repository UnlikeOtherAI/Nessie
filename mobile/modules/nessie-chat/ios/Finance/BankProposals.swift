import NessieUI
import SwiftUI

struct BankProposals: View {
  let scope: BankScope
  private var route: BankAddress { scope.route }
  private var line: Bool { route.record != nil && !route.statements }
  private var path: String {
    guard let id = route.record else { return "cash/statement-import-proposals" }
    return "cash/" + (line ? "bank-lines/" : "statements/") + id + "/proposals"
  }

  var body: some View {
    FinanceProposalFeed(session: scope.session, path: path, title: financeCopy("cashEffects.approvals"),
                        target: route.params["proposal"], current: scope.current, refresh: scope.refresh,
                        accepts: accepts, canApprove: canApprove, label: label, open: open,
                        include: include, review: review)
  }

  private func include(_ item: ChatValue) -> Bool {
    route.account == nil || item["review"]["accountId"].text == route.account
  }

  private func open(_ id: String) {
    var fields = route.params
    fields["proposal"] = id
    scope.open(financePath(scope.session.route.path, fields))
  }

  private func accepts(_ item: ChatValue) -> Bool {
    let info = item["review"]
    guard financeCurrencies.contains(info["currency"].text), UUID(uuidString: info["accountId"].text) != nil,
      route.record == nil || info["accountId"] == scope.row["accountId"] else { return false }
    if line {
      return item["operation"].text == "finance.cash.match_group" && info["lineId"].text == route.record
        && info["currency"] == scope.row["currency"] && info["lineAmount"] == scope.row["amount"]
    }
    guard item["operation"].text == "finance.cash.statement" else { return false }
    if route.record == nil { return info["action"].text == "statementImport" && info["statementId"] == .null }
    return info["statementId"].text == route.record &&
      ["statementClose", "statementCorrect", "statementReopen"].contains(info["action"].text)
  }

  private func canApprove(_ item: ChatValue) -> Bool {
    guard scope.write else { return false }
    let info = item["review"]
    if !line { return route.record == nil || info["revision"] == scope.row["statement"]["revision"] }
    let previous = Set(info["previousEntries"].items.map(\.id))
    let last = scope.row["matchHistory"]["rows"].items.first?["key"] ?? .null
    return !scope.row["locked"].yes && last == info["previousMatchKey"]
      && previous == Set(scope.row["matchedEntries"].items.map(\.id))
  }

  private func label(_ item: ChatValue) -> String {
    let info = item["review"]
    if line {
      let count = info["entries"].items.count
      if count > 1 { return bankCopy("matchSelected") }
      return cashCopy(count == 0 ? "action.unmatch" : "action.match")
    }
    if info["action"].text == "statementImport" { return bankCopy("saveImport") }
    return bankCopy("action." + info["action"].text.dropFirst("statement".count).lowercased())
  }

  @ViewBuilder private func review(_ item: ChatValue, valid: @escaping () -> Bool) -> some View {
    let info = item["review"]
    NessieSection(info["accountName"].text) {
      if line {
        NessieValueRow(info["lineDescription"].text, value: financeAmount(info, amount: info["lineAmount"].text))
        NessieValueRow(financeDate(info["lineDate"].text), value: info["lineReference"].text)
        BankComparison(previous: info["previousEntries"].items, next: info["entries"].items,
                       currency: info["currency"].text)
      } else {
        let name = info["filename"] == .null ? bankCopy("pasted") : info["filename"].text
        NessieValueRow(bankCopy("statement"), value: name)
        let amount = financeAmount(info, amount: info["closingAmount"].text)
        NessieValueRow(financeDate(info["endDate"].text), value: amount)
        if info["nextEndDate"] != .null {
          let next = financeAmount(info, amount: info["nextClosingAmount"].text)
          NessieValueRow("→ " + financeDate(info["nextEndDate"].text), value: next)
        }
        ForEach(["recordedBalance", "difference"], id: \.self) { key in
          if info[key] != .null { NessieValueRow(bankCopy(key), value: financeAmount(info, amount: info[key].text)) }
        }
        if info["reason"] != .null { NessieValueRow(bankCopy("reason"), value: info["reason"].text) }
        if route.record == nil && item["status"].text == "completed" {
          NessieButton(bankCopy("viewStatement")) {
            if valid() { scope.statement(item["receipt"]["resultId"].text) }
          }
        }
      }
      if item["status"].text == "pending" && !canApprove(item) { NessieNotice(cashCopy("conflict")) }
    }
    if info["action"].text == "statementImport" { BankRows(value: info) }
  }
}
