import Foundation

struct DraftContent: Equatable {
  static let addresses = ["billTo.commercial", "payer.commercial", "issuerIntent", "serviceLocation"]
  static let document = ["currency", "issueDate", "dueDate", "terms"]
  static let lineFields = ["description", "quantity", "unitPrice", "discountPercent"]
  static let commercial = ["legalName", "registration", "taxIdentifier"]
  static let address = ["lines.0", "lines.1", "locality", "region", "postalCode", "countryCode"]
  static let slots = ["billTo", "payer", "deliveryContact"]
  static let empty = ChatValue.object([
    "schemaVersion": .number(1), "billTo": .null, "payer": .null, "deliveryContact": .null,
    "serviceLocation": .null, "issuerIntent": .object([:]), "currency": .null, "issueDate": .null,
    "dueDate": .null, "terms": .null, "lines": .array([]), "evidence": .array([])
  ])
  var raw = empty

  subscript(_ path: String) -> String {
    get { raw.atField(path)["value"].text }
    set {
      if self[path] == newValue { return }
      let cleared: ChatValue? = Self.document.contains(path) ? .null : nil
      raw = raw.settingField(path, newValue.isEmpty ? cleared : .entered(.string(newValue)))
    }
  }

  mutating func select(_ slot: String, role: String, reference: ChatValue) {
    if reference == raw[slot]["reference"] { return }
    var party: ChatValue = .object(["role": .string(role), "reference": reference])
    if slot != "deliveryContact" { party = party.settingField("commercial", .object([:])) }
    raw = raw.settingField(slot, reference == .null ? .null : party)
  }

  mutating func addLine() {
    let line = ChatValue.object(["lineId": .string(UUID().uuidString.lowercased())])
    raw = raw.settingField("lines", .array(raw["lines"].items + [line]))
  }

  mutating func remove(_ path: String, at index: Int) {
    var rows = raw.atField(path).items
    guard rows.indices.contains(index) else { return }
    rows.remove(at: index)
    raw = raw.settingField(path, .array(rows))
  }

  mutating func changeTax(_ index: Int, mode: String, rates: [ChatValue]) {
    var value: ChatValue = .object(["mode": .string(mode)])
    if mode != "none" { value = value.settingField("components", .array(rates)) }
    let path = "lines.\(index).tax"
    if value != raw.atField(path)["value"] { raw = raw.settingField(path, .entered(value)) }
  }

  static func rate() -> ChatValue {
    .object(["componentId": .string(UUID().uuidString.lowercased()), "ratePercent": .string("")])
  }

  var normalized: ChatValue {
    var content = raw
    for owner in Self.addresses {
      let path = owner + ".address"
      var address = raw.atField(path)
      guard address != .null else { continue }
      let rows = address["lines"].items.filter { $0 != .null }
      address = address.settingField("lines", rows.isEmpty ? nil : .array(rows))
      if address.documentFields.isEmpty {
        content = owner == "serviceLocation" ? content.settingField(owner, .null) : content.settingField(path, nil)
      } else { content = content.settingField(path, address) }
    }
    return content
  }

  func issues() -> [String: String] {
    var issues = [String: String]()
    if raw["billTo"] == .null { issues["billTo"] = "document" }
    if !self["currency"].isEmpty && !financeCurrencies.contains(self["currency"]) { issues["currency"] = "currency" }
    for key in ["issueDate", "dueDate"] where !self[key].isEmpty && !LedgerAddress.day(self[key]) {
      issues[key] = "date"
    }
    if self["terms"].utf16.count > 2000 { issues["terms"] = "terms" }
    for key in ["name", "phone"] where self["deliveryContact." + key].utf16.count > 500 {
      issues["deliveryContact." + key] = "text"
    }
    let email = self["deliveryContact.email"]
    if !email.isEmpty && (email.utf16.count > 320 ||
      email.range(of: #"^[^@\s]+@[^@\s]+\.[^@\s]+$"#, options: .regularExpression) == nil) {
      issues["deliveryContact.email"] = "email"
    }
    checkAddresses(&issues)
    for (index, line) in raw["lines"].items.enumerated() {
      checkLine(line, path: "lines.\(index).", issues: &issues)
    }
    return issues
  }

  private func checkAddresses(_ issues: inout [String: String]) {
    let content = normalized
    for owner in Self.addresses {
      for key in Self.commercial where self[owner + "." + key].utf16.count > 500 {
        issues[owner + "." + key] = "text"
      }
      let path = owner + ".address."
      let address = content.atField(owner + ".address")
      guard address != .null else { continue }
      if address["lines"].items.isEmpty { issues[path + "lines.0"] = "addressLines" }
      for key in Self.address where self[path + key].utf16.count > 500 { issues[path + key] = "text" }
      let country = self[path + "countryCode"]
      if country.utf8.count != 2 || !country.utf8.allSatisfy({ (65...90).contains($0) }) {
        issues[path + "countryCode"] = "countryCode"
      }
    }
  }

  private func checkLine(_ row: ChatValue, path: String, issues: inout [String: String]) {
    let text = self[path + "description"]
    if !(1...500).contains(text.utf16.count) { issues[path + "description"] = "description" }
    let quantity = self[path + "quantity"]
    if quantity.prefix(while: { $0 != "." }).count > 12 || financeDecimal(quantity, scale: 6) != quantity
      || !quantity.contains(where: { "123456789".contains($0) }) { issues[path + "quantity"] = "quantity" }
    let price = self[path + "unitPrice"]
    if financeDecimal(price, scale: 8) != price { issues[path + "unitPrice"] = "unitPrice" }
    if !Self.percent(self[path + "discountPercent"]) { issues[path + "discountPercent"] = "discountPercent" }
    let tax = row["tax"]["value"]
    let mode = tax["mode"].text
    let rates = tax["components"].items
    if !["inclusive", "exclusive", "none"].contains(mode) { issues[path + "tax"] = "tax" } else if
      mode == "inclusive" && rates.count != 1 || mode == "exclusive" && !(1...10).contains(rates.count) {
      issues[path + "tax"] = "taxComponents"
    }
    for (index, rate) in rates.enumerated() where !Self.percent(rate["ratePercent"].text) {
      issues[path + "tax.\(index)"] = "rate"
    }
  }

  private static func percent(_ raw: String) -> Bool {
    guard financeDecimal(raw, scale: 6) == raw, let value = Decimal(string: raw) else { return false }
    return value <= 100
  }
}
