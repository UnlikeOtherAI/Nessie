import Foundation

/// The original account remains the edit fence even when its read lease renews.
struct CashEntry: Equatable {
  var action: String
  let fixed: ChatValue
  var values: [String: String]
  var picks = [String: ChatValue]()

  init(action: String, page: ChatValue, today: String) {
    self.action = action
    fixed = page["selectedAccount"]
    values = ["date": today, "opening": "0", "currency": page["preferredCurrency"].text,
              "name": action == "renameAccount" ? fixed["title"].text : ""]
  }

  func allowed(_ page: ChatValue) -> Bool {
    let row = page["selectedAccount"]
    guard page["write"].yes, row.id == fixed.id else { return false }
    let archived = row["archived"].yes
    switch action {
    case "renameAccount": return row != .null && row["title"] == fixed["title"]
    case "reactivateAccount": return row != .null && archived
    case "archiveAccount": return row != .null && !archived
    case "account": return row == .null && page["area"].text == "accounts"
    case "supplier": return row == .null && page["area"].text == "suppliers"
    case "entry", "transfer":
      return !archived && page["area"].text == "transactions" && row["currency"] == fixed["currency"]
    default: return false
    }
  }

  var account: ChatValue { fixed != .null ? fixed : picks["account"] ?? .null }
  var source: String { account["currency"].text }
  var target: String { picks["destination"]?["currency"].text ?? "" }
  var foreign: Bool { !source.isEmpty && !target.isEmpty && source != target }

  mutating func pick(_ key: String, _ row: ChatValue?) {
    if key == "account" {
      picks["destination"] = nil
      picks["receipt"] = nil
    }
    if key == "account" || key == "destination" { values["receivedAmount"] = nil }
    picks[key] = row
  }

  private func value(_ key: String) -> String {
    (values[key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private func amount(_ key: String, currency: String, signed: Bool = false) -> String? {
    guard let scale = financeScales[currency],
      let result = financeDecimal(value(key), scale: scale, signed: signed),
      key == "opening" || result.contains(where: { "123456789".contains($0) }) else { return nil }
    return result
  }

  var command: [String: Any]? {
    let name = value("name")
    let date = value("date")
    let named = (1...240).contains(name.utf16.count)
    switch action {
    case "account":
      let currency = value("currency")
      guard named, !date.isEmpty, let opening = amount("opening", currency: currency, signed: true) else { return nil }
      return ["action": action, "name": name, "date": date, "opening": ["currency": currency, "amount": opening]]
    case "supplier":
      guard named, value("reference").utf16.count <= 240 else { return nil }
      return ["action": action, "name": name, "reference": value("reference")]
    case "renameAccount":
      guard fixed != .null, named, fixed["title"].text != name else { return nil }
      return ["action": action, "name": name, "accountId": fixed.id, "expectedName": fixed["title"].text]
    case "archiveAccount", "reactivateAccount":
      return fixed == .null ? nil : ["action": action, "accountId": fixed.id]
    case "entry", "transfer":
      let description = value("description")
      guard (1...240).contains(description.utf16.count), !date.isEmpty, UUID(uuidString: account.id) != nil,
        let total = amount("amount", currency: source, signed: action == "entry") else { return nil }
      var fields: [String: Any] = ["action": action, "accountId": account.id, "date": date,
                                   "description": description, "amount": total]
      if action == "entry" {
        if !value("category").isEmpty { fields["categoryId"] = value("category") }
        fields["supplierId"] = picks["supplier"].map { $0.id as Any } ?? NSNull()
        fields["receiptId"] = picks["receipt"].map { $0.id as Any } ?? NSNull()
        return fields
      }
      guard let destination = picks["destination"], destination.id != account.id,
        financeScales[target] != nil else { return nil }
      fields["destinationId"] = destination.id
      if foreign {
        guard let received = amount("receivedAmount", currency: target) else { return nil }
        fields["receivedAmount"] = received
      }
      if !value("feeAmount").isEmpty {
        guard let fee = amount("feeAmount", currency: source) else { return nil }
        fields["feeAmount"] = fee
      }
      return fields
    default: return nil
    }
  }
}
