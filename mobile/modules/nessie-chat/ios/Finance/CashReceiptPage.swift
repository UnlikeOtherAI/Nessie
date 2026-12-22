import NessieUI
import SwiftUI

let cashReceipts = "/finance/live/cash/receipts/"

struct CashReceiptAccess {
  let row: ChatValue
  var move: ChatValue { row["movement"] }
  var unposted: Bool { row["status"].text == "unposted" && row["payableBill"] == .null }
  var edit: Bool { unposted && row["write"].yes }
  var balanced: Bool { row["lines"]["total"] == .null || row["lines"]["total"] == row["money"]["amount"] }
  var post: Bool { unposted && balanced && row["post"].yes }
  var match: Bool { unposted && balanced && row["link"].yes }
  var detach: Bool { move["existing"].yes && !move["locked"].yes && row["link"].yes }
  var void: Bool {
    row["void"].yes && row["payableBill"] == .null && (unposted ||
      (row["status"].text == "posted" && !move["existing"].yes && !move["matched"].yes))
  }
  var actions: [String] {
    var options = [String]()
    if edit { options += ["editReceipt", "setReceiptLines"] }
    if post { options.append("postReceipt") }
    if void { options.append("voidReceipt") }
    if detach { options.append("detachReceipt") }
    return options
  }

  func command(_ action: String) -> [String: Any] {
    ["action": action, "receiptId": row.id, "expectedRevision": row["revision"].count]
  }
}

struct CashReceiptPage: View {
  let session: FinanceSession
  @State private var action = ""
  @State private var version = 0

  var body: some View {
    FinanceRead(session: session, load: load) { data, valid, refresh in
      NessieScreen(surface: .grouped, onRefresh: { await MainActor.run { refresh() } }, content: {
        if session.route.recordID == nil {
          if data["write"].yes {
            CashReceiptForm(session: session, row: .null, currency: data["preferredCurrency"].text,
                            current: valid, refresh: refresh)
          } else { NessieNotice(cashCopy("denied")).nessiePageMargin() }
        } else {
          let access = CashReceiptAccess(row: data)
          if action.isEmpty {
            detail(access, valid: valid, refresh: refresh)
          } else {
            let finish = { action = ""; refresh() }
            if version != data["revision"].count || !access.actions.contains(action) {
              NessieErrorState(cashCopy("conflict"), retry: finish)
            } else {
              editor(access, valid: valid, refresh: finish)
            }
            NessieButton(financeCopy("cancel")) { action = "" }.nessiePageMargin()
          }
        }
      })
    }
  }

  private func load() async throws -> ChatValue {
    guard let id = session.route.recordID else { return try await session.cashPage("receipts") }
    let row = try await session.scoped("cash/receipts/" + id + "?page=" + String(session.route.page))
    guard row.id == id, row["historyPage"].count == session.route.page, row["revision"].count >= 1,
      case .array(let history) = row["history"], history.count <= 25, case .flag = row["write"],
      ["unposted", "posted", "voided"].contains(row["status"].text),
      financeCurrencies.contains(row["money"]["currency"].text),
      !row["filename"].text.isEmpty, !row["filename"].text.contains("/"), !row["filename"].text.contains("\\")
    else { throw URLError(.badServerResponse) }
    return row
  }

  @ViewBuilder private func editor(_ access: CashReceiptAccess, valid: @escaping () -> Bool,
                                   refresh: @escaping () -> Void) -> some View {
    if action == "editReceipt" {
      CashReceiptForm(session: session, row: access.row, currency: "", current: valid, refresh: refresh)
    } else if action == "setReceiptLines" {
      ReceiptLineEditor(session: session, access: access, current: valid, refresh: refresh)
    } else {
      ReceiptDecision(session: session, access: access, action: action, current: valid, refresh: refresh)
    }
  }

  @ViewBuilder private func detail(_ access: CashReceiptAccess, valid: @escaping () -> Bool,
                                   refresh: @escaping () -> Void) -> some View {
    let row = access.row
    let open: (String) -> Void = { if valid() { session.open($0) } }
    NessieSection(row["label"].text) {
      NessieValueRow(cashCopy("status"), value: cashCopy(row["status"].text))
      ReceiptFacts(row: row)
      if let bill = payableLink(row["payableBill"]) {
        NessieListRow(financeCopy("payables.openBill"), accessory: .chevron) { open(bill) }
      }
      if access.move != .null { movement(access, open: open) }
    }
    FinanceDownload(session: session, title: cashCopy("openOriginal"), name: row["filename"].text,
                    path: "cash/receipts/" + row.id + "/original", current: valid)
    if !access.balanced { NessieNotice(cashCopy("receiptLineTotal"), tone: .warning).nessiePageMargin() }
    if access.move["matched"].yes && !access.move["existing"].yes && row["void"].yes {
      NessieNotice(cashCopy("matchedReceipt")).nessiePageMargin()
    }
    ReceiptProposals(session: session, access: access, current: valid, refresh: refresh)
    NessieSection {
      ForEach(access.actions, id: \.self) { name in
        if session.route.params["proposal"] == nil || name == "editReceipt" {
          NessieListRow(receiptAction(name), accessory: .chevron) {
            if valid() {
              version = row["revision"].count
              action = name
            }
          }
        }
      }
    }
    if access.match {
      CashReceiptMatch(session: session, source: "receipt", id: row.id, current: valid, refresh: refresh)
    }
    ReceiptCategory(session: session, row: row, current: valid, refresh: refresh).id(row["revision"])
    ReceiptLines(evidence: row["lines"], money: row["money"])
    history(row, open: open)
  }

  private func payableLink(_ bill: ChatValue) -> String? {
    guard UUID(uuidString: bill.id) != nil, UUID(uuidString: bill["supplierId"].text) != nil else { return nil }
    return "/finance/live/cash/suppliers/" + bill["supplierId"].text + "?bill=" + bill.id
  }

  @ViewBuilder private func movement(_ access: CashReceiptAccess, open: @escaping (String) -> Void) -> some View {
    let move = access.move
    let root = "/finance/live/cash/transactions/"
    NessieListRow(move["account"].text, subtitle: move["date"].text, accessory: .chevron) { open(root + move.id) }
    if move["reversal"] != .null {
      NessieListRow(cashCopy("kind.reversal"), subtitle: move["reversal"]["date"].text, accessory: .chevron) {
        open(root + move["reversal"].id)
      }
    }
    if move["existing"].yes {
      NessieNotice(cashCopy(move["locked"].yes ? "receiptMatch.locked" : "receiptMatch.linked"))
    }
  }

  @ViewBuilder private func history(_ row: ChatValue, open: @escaping (String) -> Void) -> some View {
    let events = row["history"].items
    ForEach(events.indices, id: \.self) { index in
      let event = events[index]
      let kind = event["kind"].text
      NessieSection(cashCopy("receiptHistory." + kind)) {
        NessieValueRow(cashCopy("receiptHistory.recordedAt"), value: event["recordedAt"].text)
        let actor = event["actorName"].text.isEmpty ? event["actorId"].text : event["actorName"].text
        if !actor.isEmpty { NessieValueRow(ledgerCopy("actor"), value: actor) }
        if event["reason"] != .null { NessieValueRow(cashCopy("reason"), value: event["reason"].text) }
        if kind == "edited" { ReceiptFacts(row: event["previous"]) }
        if kind == "categorised" {
          NessieValueRow(cashCopy("category"), value: event["category"] == .null
            ? financeCopy("cashLabels.uncategorized") : event["category"]["name"].text)
        }
        if event["movement"] != .null {
          let move = event["movement"]
          NessieListRow(move["title"].text, subtitle: move["date"].text + " · " + move["account"].text,
                        accessory: .chevron) { open("/finance/live/cash/transactions/" + move.id) }
        }
      }
      if kind == "lines" { ReceiptLines(evidence: event["previous"], money: row["money"]) }
    }
    let page = session.route.page
    let jump: (Int) -> Void = { next in open(cashReceipts + row.id + "?page=" + String(next)) }
    NessiePager(page: page, hasNext: page * 25 < row["historyTotal"].count,
                onPrevious: { jump(page - 1) }, onNext: { jump(page + 1) }).nessiePageMargin()
  }
}

private struct ReceiptFacts: View {
  let row: ChatValue

  var body: some View {
    NessieValueRow(cashCopy("description"), value: row["label"].text)
    NessieValueRow(cashCopy("date"), value: row["date"].text)
    NessieValueRow(cashCopy("amount"), value: financeAmount(row["money"]))
    ForEach(["merchant", "vatAmount", "supplier", "receiptNumber"], id: \.self) { key in
      let value = row[key].text
      if !value.isEmpty {
        NessieValueRow(cashCopy(key), value: key == "vatAmount" ? financeAmount(row["money"], amount: value) : value)
      }
    }
  }
}
