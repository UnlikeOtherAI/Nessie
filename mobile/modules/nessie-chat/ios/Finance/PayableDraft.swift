import Foundation

struct PayableDraft: Equatable {
  let action: String
  let supplier: String
  let bill: ChatValue
  var adjustment = ChatValue.null
  var reference = ""
  var date = ""
  var due = ""
  var currency = ""
  var amount = ""
  var receipt: ChatValue?
  var account: ChatValue?
  var link = false
  var debit: ChatValue?

  var title: String { action == "reversal" && adjustment["allocation"].yes ? "detachDebit" : action }
  var correction: Bool { ["voidBill", "reversal", "reverseCredit"].contains(action) }
  var code: String { action == "bill" ? currency : bill["total"]["currency"].text }

  func allowed(_ data: ChatValue) -> Bool {
    guard data["write"].yes, data["supplier"].id == supplier, bill == data["selectedBill"] else { return false }
    if action == "bill" { return bill == .null }
    guard bill != .null else { return false }
    if action == "voidBill" { return bill["canVoid"].yes }
    if correction { return adjustment["canReverse"].yes && bill["adjustments"].items.contains(adjustment) }
    return (Decimal(string: bill["due"]["amount"].text) ?? 0) > 0
  }

  var command: [String: Any]? {
    let reason = reference.trimmingCharacters(in: .whitespacesAndNewlines)
    guard (1...240).contains(reason.utf16.count) else { return nil }
    var result: [String: Any] = ["action": action, "reference": reason]
    if action == "bill" {
      guard LedgerAddress.day(date), LedgerAddress.day(due), due >= date,
        let value = positive(amount) else { return nil }
      result["issuedOn"] = date
      result["dueOn"] = due
      result["supplierId"] = supplier
      result["money"] = ["amount": value, "currency": code]
      result["sourceReceiptId"] = receipt?.id
      return result
    }
    let day = link ? debit?["date"].text ?? "" : date
    guard bill["revision"].count >= 1, LedgerAddress.day(day), day >= bill["issuedOn"].text else { return nil }
    result["date"] = day
    result["expectedRevision"] = bill["revision"].count
    result["billId"] = bill.id
    if correction {
      if action != "voidBill" { result["adjustmentId"] = adjustment.id }
      return result
    }
    let raw = link ? debit?["money"]["amount"].text ?? "" : amount
    guard let value = positive(raw), let number = Decimal(string: value),
      let balance = Decimal(string: bill["due"]["amount"].text), number <= balance else { return nil }
    result["amount"] = value
    if action == "payment" {
      if link {
        guard let debit, debit["money"]["currency"].text == code else { return nil }
        result["existingEntryId"] = debit.id
        result["accountId"] = debit["accountId"].text
      } else {
        guard let account, account["currency"].text == code else { return nil }
        result["accountId"] = account.id
      }
    }
    return result
  }

  private func positive(_ raw: String) -> String? {
    guard let scale = financeScales[code], let value = financeDecimal(raw, scale: scale),
      let number = Decimal(string: value), number > 0 else { return nil }
    return value
  }
}
