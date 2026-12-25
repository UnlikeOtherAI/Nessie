import NessieUI
import SwiftUI

struct PaymentFacts: View {
  let book: SettlementBook
  let action: PaymentOperation
  let command: ChatValue
  let words: ChatValue
  let current: () -> Bool

  var body: some View {
    let date = ["receivedDate", "effectiveDate", "refundedDate"].map { command[$0].text }.first { !$0.isEmpty }
    let amount = action == .reverse ? words["allocated"] : command["money"]
    NessieNotice(action.meaning)
    NessieValueRow(settlementCopy("fields.amount"), value: financeAmount(amount))
    NessieValueRow(settlementCopy("fields.date"), value: financeDate(date ?? ""))
    party("debtor", command["debtor"] == .null ? words["debtor"]["reference"] : command["debtor"])
    if action == .record {
      NessieValueRow(settlementCopy("fields.payerDescription"), value: command["payer"]["description"].text)
      if command["payer"]["reference"] == .null {
        NessieNotice(settlementCopy("unlinkedPayer"))
      } else { party("payer", command["payer"]["reference"]) }
    }
    if !words["source"].text.isEmpty {
      NessieValueRow(settlementCopy("destination"), value: words["source"].text)
    }
    if action == .record || action == .refund {
      NessieValueRow(settlementCopy("fields.evidence"), value: command["evidence"]["reference"].text)
    }
    if action == .allocate {
      let disputed = command["disputedAmount"]
      let text = disputed == .null ? settlementCopy("notKnown") : financeAmount(disputed)
      NessieValueRow(settlementCopy("fields.disputedAmount"), value: text)
    }
    if action == .reverse {
      NessieValueRow(settlementCopy("fields.reason"), value: command["reason"].text)
      if !words["invoice"].text.isEmpty {
        let parts = [words["invoice"].text, financeAmount(words["allocated"]),
                     financeDate(words["allocationDate"].text)]
        NessieValueRow(settlementCopy("destination"), value: parts.filter { !$0.isEmpty }.joined(separator: " · "))
      }
    }
    invoice
  }

  @ViewBuilder private var invoice: some View {
    let id = action == .allocate ? command["invoiceId"].text : words["invoiceId"].text
    if UUID(uuidString: id) != nil {
      let number = words["invoice"].text
      if !number.isEmpty { NessieValueRow(settlementCopy("invoice"), value: number) }
      if book.books.allows("invoice") {
        NessieButton(settlementCopy("viewInvoice")) {
          if current() { book.session.open(book.books.entities.path("/finance/live/invoices/" + id)) }
        }
      }
    }
  }

  @ViewBuilder private func party(_ name: String, _ reference: ChatValue) -> some View {
    if let link = book.client(reference) {
      let version = name == "debtor" ? command["reviewed"]["debtor"]["recordVersion"].text : ""
      FinanceClientName(session: book.session, reference: link.reference, known: words[name]["label"].text,
                        version: version) { value in
        NessieListRow(settlementCopy("fields." + name), subtitle: value, accessory: .chevron) {
          if current() { book.session.open(book.books.entities.path(link.financePath)) }
        }
      }
    }
  }
}
