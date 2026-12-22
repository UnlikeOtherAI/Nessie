import NessieUI
import SwiftUI

struct PayableProposals: View {
  let session: FinanceSession
  let supplier: String
  let bill: ChatValue
  let write: Bool
  let current: () -> Bool
  let refresh: () -> Void

  var body: some View {
    let fields = ["supplierId": supplier, "billId": bill.id]
    FinanceProposalFeed(session: session, path: financePath("cash/payables/proposals", fields),
                        title: payableCopy("review.title"), target: session.route.params["proposal"],
                        current: current, refresh: refresh, accepts: accepts, canApprove: canApprove,
                        label: { $0["review"]["reference"].text }, open: open, review: review)
  }

  private func open(_ id: String) {
    var params = session.route.params
    params["proposal"] = id
    session.open(financePath(session.route.path, params))
  }

  private func accepts(_ item: ChatValue) -> Bool {
    let review = item["review"]
    let action = review["action"].text
    let suffix = ["voidBill": "void_bill", "reverseCredit": "reverse_credit"][action] ?? action
    return review["supplier"].id == supplier && review["bill"].id == bill.id
      && ["bill", "payment", "credit", "reversal", "voidBill", "reverseCredit"].contains(action)
      && (action == "bill") == (bill == .null) && item["operation"].text == "finance.payable." + suffix
      && !review["amount"]["amount"].text.isEmpty && !review["resultingOutstanding"]["amount"].text.isEmpty
  }

  private func canApprove(_ item: ChatValue) -> Bool {
    write && item["review"]["bill"]["revision"] == bill["revision"]
  }

  @ViewBuilder private func review(_ item: ChatValue, valid: @escaping () -> Bool) -> some View {
    let info = item["review"]
    let linked = info["existingDebit"]
    NessieSection(payableCopy(info["action"].text)) {
      NessieValueRow(cashCopy("supplier"), value: info["supplier"]["name"].text)
      NessieValueRow(cashCopy("reference"), value: info["reference"].text)
      NessieValueRow(cashCopy("date"), value: financeDate(info["date"].text))
      NessieValueRow(payableCopy("dueOn"), value: financeDate(info["dueOn"].text))
      NessieValueRow(cashCopy("amount"), value: financeAmount(info["amount"]))
      NessieValueRow(payableCopy("outstanding"), value: financeAmount(info["currentOutstanding"]))
      NessieValueRow(payableCopy("review.resultingOutstanding"), value: financeAmount(info["resultingOutstanding"]))
      if info["sourceReceipt"] != .null {
        NessieListRow(info["sourceReceipt"]["label"].text, accessory: .chevron) {
          if valid() { session.open(cashReceipts + info["sourceReceipt"].id) }
        }
      }
      if info["originalAdjustment"] != .null {
        NessieValueRow(payableCopy("review.originalAdjustment"), value: info["originalAdjustment"]["reference"].text)
      }
      if info["account"] != .null { NessieValueRow(cashCopy("account"), value: info["account"]["name"].text) }
      if linked != .null {
        NessieValueRow(payableCopy("recordedDebit"), value: linked["description"].text)
        NessieValueRow(linked["accountName"].text, value: financeAmount(linked["money"]))
      }
      if info["cashEffect"] != .null {
        NessieValueRow(payableCopy("review.cashEffect"), value: financeAmount(info["cashEffect"]))
      } else { NessieNotice(payableCopy("noCashChange")) }
      if item["status"].text == "completed", UUID(uuidString: item["receipt"]["billId"].text) != nil {
        NessieListRow(payableCopy("openBill"), accessory: .chevron) {
          if valid() { session.open(supplierRoot + supplier + "?bill=" + item["receipt"]["billId"].text) }
        }
      }
    }
  }
}
