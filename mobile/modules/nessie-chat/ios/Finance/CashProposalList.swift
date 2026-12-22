import NessieUI
import SwiftUI

struct CashProposalList: View {
  let session: FinanceSession
  let area: String
  var entry: String?
  let permitted: Bool
  let current: () -> Bool
  let refresh: () -> Void

  var body: some View {
    let query = ["kind": entry == nil ? area : "transaction", "id": entry ?? ""]
    FinanceProposalFeed(session: session, path: financePath("cash/effect-proposals", query),
                        title: financeCopy("cashEffects.approvals"), target: session.route.params["proposal"],
                        current: current, refresh: refresh, accepts: matches, canApprove: { _ in permitted },
                        label: label, open: open, review: review)
  }

  private func open(_ id: String) {
    session.open(financePath(session.route.path, ["proposal": id]))
  }

  private func label(_ row: ChatValue) -> String {
    let command = row["review"]["command"]
    return [cashCopy("action." + command["action"].text), command["name"].text, command["description"].text]
      .filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private func matches(_ row: ChatValue) -> Bool {
    let command = row["review"]["command"]
    let action = command["action"].text
    let operations = ["account": "open_account", "entry": "post_entry", "transfer": "transfer",
                      "reverseEntry": "reverse_entry"]
    let receipt = row["receipt"]
    let complete = receipt["key"].text == row.id && UUID(uuidString: receipt["resultId"].text) != nil
    guard let operation = operations[action], row["operation"].text == "finance.cash." + operation,
      case .array(let lines) = row["review"]["movements"], lines.count <= 3,
      lines.allSatisfy({ !$0["accountName"].text.isEmpty && !$0["money"]["amount"].text.isEmpty }),
      row["status"].text == "completed" ? complete : receipt == .null
    else { return false }
    if let entry { return action == "reverseEntry" && command["entryId"].text == entry && !lines.isEmpty }
    if area == "accounts" { return action == "account" && row["review"]["opening"] != .null }
    return action == "entry" && lines.count == 1 || action == "transfer" && lines.count >= 2
  }

  @ViewBuilder private func review(_ row: ChatValue, valid: @escaping () -> Bool) -> some View {
    CashEffectReview(session: session, row: row, valid: valid)
  }
}

struct CashEffectReview: View {
  let session: FinanceSession
  let row: ChatValue
  let valid: () -> Bool
  private var review: ChatValue { row["review"] }
  private var command: ChatValue { review["command"] }

  var body: some View {
    let action = command["action"].text
    if action == "transfer" { NessieNotice(financeCopy("cashEffects.transferOnly")).nessiePageMargin() }
    NessieSection {
      if review["opening"] != .null {
        let opening = review["opening"]
        NessieValueRow(cashCopy("name"), value: opening["name"].text)
        NessieValueRow(cashCopy("date"), value: financeDate(opening["date"].text))
        NessieValueRow(cashCopy("opening"), value: financeAmount(opening["money"]))
      }
      if command["description"] != .null {
        NessieValueRow(cashCopy("description"), value: command["description"].text)
      }
      ForEach(["supplier", "category"], id: \.self) { field in
        if review[field] != .null { NessieValueRow(cashCopy(field), value: review[field]["name"].text) }
      }
      if action == "voidReceipt" {
        let receipt = review["receiptSource"]
        NessieValueRow(cashCopy("receipt"), value: receipt["label"].text)
        NessieValueRow(cashCopy("amount"), value: financeAmount(receipt["money"]))
        NessieValueRow(cashCopy("date"), value: financeDate(receipt["date"].text))
        NessieValueRow(cashCopy("reason"), value: command["reason"].text)
      }
    }
    let rows = review["movements"].items
    if !rows.isEmpty {
      NessieSection(financeCopy("menu.transactions")) {
        ForEach(rows.indices, id: \.self) { index in movement(rows[index]) }
      }
    }
    if row["receipt"] != .null {
      let area = action == "account" ? "accounts" : action == "voidReceipt" ? "receipts" : "transactions"
      NessieButton(financeCopy("cashEffects.savedRecord")) {
        if valid() { session.open("/finance/live/cash/" + area + "/" + row["receipt"]["resultId"].text) }
      }.nessiePageMargin()
    }
  }

  @ViewBuilder private func movement(_ line: ChatValue) -> some View {
    let role = line["role"].text
    let kinds = ["transferOut": "transfer", "transferIn": "transfer", "fee": "transferFee"]
    let detail = [financeDate(line["date"].text), cashCopy("kind." + (kinds[role] ?? role)),
                  financeAmount(line["money"])].joined(separator: " · ")
    if UUID(uuidString: line["sourceId"].text) != nil {
      NessieListRow(line["accountName"].text, subtitle: detail, accessory: .chevron) {
        if valid() { session.open("/finance/live/cash/transactions/" + line["sourceId"].text) }
      }
    } else { NessieListRow(line["accountName"].text, subtitle: detail) }
  }
}
