/// A scan may fill unedited fields, but its total and VAT belong to the currency it read.
func receiptScanFields(_ facts: ChatValue, current: [String: String], edited: Set<String>) -> [String: String] {
  let currency = current["currency"] ?? ""
  let money: Set<String> = ["currency", "amount", "vatAmount"]
  let preserveMoney = !currency.isEmpty && currency != facts["money"]["currency"].text
    && !money.isDisjoint(with: edited)
  let fields = [
    "merchant": facts["supplier"].text, "description": facts["supplier"].text, "date": facts["date"].text,
    "currency": facts["money"]["currency"].text, "amount": facts["money"]["amount"].text,
    "vatAmount": facts["vatAmount"].text
  ]
  return fields.filter { key, value in
    !value.isEmpty && !edited.contains(key) && !(preserveMoney && money.contains(key))
  }
}
