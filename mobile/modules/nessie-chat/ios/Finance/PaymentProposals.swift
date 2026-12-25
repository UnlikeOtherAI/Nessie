import NessieUI
import SwiftUI

struct PaymentProposals: View {
  let book: SettlementBook
  let route: SettlementAddress
  let current: () -> Bool
  let refresh: () -> Void
  private var session: FinanceSession { book.session }

  var body: some View {
    feed("proposal", group: "settlements", title: PaymentOperation.record.title)
    feed("applicationProposal", group: "allocations", title: settlementCopy("reviewTitle"))
  }

  @ViewBuilder private func feed(_ key: String, group: String, title: String) -> some View {
    let target = session.route.params[key]?.lowercased()
    if route.client == nil || target != nil {
      let path = financePath("native/" + group + "/proposals", ["ledgerId": book.ledger])
      FinanceProposalFeed(session: session, path: path, title: title, target: target, current: current,
                          refresh: refresh, accepts: { accepts($0, record: key == "proposal") },
                          canApprove: { book.allows(operation($0)) },
                          label: { settlementCopy("actions." + operation($0)) }, open: { id in
        let path = financePath(SettlementAddress.root, [key: id])
        if current() { session.open(book.books.entities.path(path)) }
      }, refusal: { status in
        settlementCopy(key != "proposal" && status == 409 ? "states.conflict" : "states.unavailable")
      }, review: { row, valid in
        if let action = PaymentOperation(rawValue: operation(row)) {
          proposal(row["review"], action: action, valid: valid)
        }
      })
    }
  }

  private func operation(_ row: ChatValue) -> String {
    String(row["operation"].text.dropFirst("finance.native.".count))
  }

  private func accepts(_ row: ChatValue, record: Bool) -> Bool {
    let review = row["review"]
    let receipt = row["receipt"]
    let name = operation(row)
    let result = review[record ? "settlementId" : "resultId"]
    let code = review["money"]["currency"].text
    guard let action = PaymentOperation(rawValue: name), row["operation"].text == "finance.native." + name,
      (action == .record) == record, UUID(uuidString: row["key"].text) != nil,
      review["ledgerId"].text == book.ledger, UUID(uuidString: result.text) != nil,
      book.client(review["debtor"]) != nil, route.client.map({ .reference($0) == review["debtor"] }) ?? true,
      ((try? book.scope.amount(review["money"], code)) ?? 0) > 0,
      LedgerAddress.day(review[record ? "receivedDate" : "date"].text),
      (row["status"].text == "completed") == (receipt != .null),
      receipt == .null || (receipt["key"] == row["key"] && receipt["ledgerId"].text == book.ledger
        && receipt["action"].text == name && receipt["resultId"] == result) else { return false }
    if !record { return validApplication(review, action: action, currency: code) }
    let payer = review["payer"]["reference"]
    return book.scope.selected(review["issuer"]) && UUID(uuidString: review["issuer"]["issuerId"].text) != nil
      && review["issuerConfigurationHash"].text.count == 64 && !review["payer"]["description"].text.isEmpty
      && (payer == .null || book.client(payer) != nil) && !review["evidence"]["reference"].text.isEmpty
      && review.atField("reviewed.debtor.reference") == review["debtor"]
      && review.atField("reviewed.payer.reference") == payer
      && review.atField("reviewed.attachment.attachmentId") == review["evidence"]["attachmentId"]
  }

  private func validApplication(_ review: ChatValue, action: PaymentOperation, currency: String) -> Bool {
    let capacity = review["capacity"]
    let source = capacity["source"]
    let kind = source["kind"].text
    guard review["action"].text == action.rawValue, ["credit", "settlement"].contains(kind),
      UUID(uuidString: source[kind + "Id"].text) != nil, !review["sourceLabel"].text.isEmpty,
      (try? book.scope.amount(capacity["available"], currency)) != nil else { return false }
    if action == .refund { return !review["evidence"]["reference"].text.isEmpty }
    let invoice = review["invoice"]
    let balance = invoice["balance"]
    guard !invoice["number"].text.isEmpty, UUID(uuidString: balance["invoiceId"].text) != nil,
      (try? book.scope.amount(balance["outstanding"], currency)) != nil,
      balance["throughSequence"] == capacity["throughSequence"] else { return false }
    if action == .reverse {
      return UUID(uuidString: review["allocationId"].text) != nil && !review["reason"].text.isEmpty
    }
    guard let disputed = review.documentFields["disputedAmount"] else { return false }
    return disputed == .null || (try? book.scope.amount(disputed, currency)) != nil
  }

  private func proposal(_ row: ChatValue, action: PaymentOperation, valid: @escaping () -> Bool) -> some View {
    let balance = row["invoice"]["balance"]
    let command = row.settingField("effectiveDate", row["date"]).settingField("invoiceId", balance["invoiceId"])
    let words = ChatValue.object(["allocated": row["money"], "invoice": row["invoice"]["number"],
                                  "invoiceId": balance["invoiceId"]])
    return NessieSection(action.title) {
      PaymentFacts(book: book, action: action, command: command, words: words, current: valid)
      if action != .record {
        let source = row["capacity"]["source"]
        let credit = source["kind"].text == "credit"
        let root = credit ? "/finance/live/credits" : SettlementAddress.root
        let id = source[credit ? "creditId" : "settlementId"].text
        NessieListRow(settlementCopy(credit ? "creditSource" : "receiptTitle"),
                      subtitle: row["sourceLabel"].text, accessory: .chevron) {
          if valid() { session.open(book.books.entities.path(root + "/" + id)) }
        }
        NessieValueRow(settlementCopy("capacity.available"), value: financeAmount(row["capacity"]["available"]))
        if action != .refund {
          NessieValueRow(settlementCopy("due"), value: financeAmount(balance["outstanding"]))
        }
      }
    }
  }
}
