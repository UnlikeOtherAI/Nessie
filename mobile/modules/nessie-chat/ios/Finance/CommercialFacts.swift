import Foundation

struct InvoiceCountry {
  let code: String
  let currency: String
  let locale: String
  let territory: String
  let method: String
  let rateSource: String
  let territories: [String]
  let forms: [String]
  let locales: [String]

  init(_ values: [String]) {
    code = values[0]
    currency = values[1]
    locale = values[2]
    territory = values[3]
    method = values[4]
    rateSource = values[5]
    territories = values[6].split(separator: " ").map(String.init)
    forms = values[7].split(separator: " ").map(String.init)
    locales = values[8].split(separator: " ").map(String.init)
  }
}

struct CommercialField {
  let key: String
  let type: String
  let optional: Bool
  let options: [String]

  init(_ key: String, _ type: String, _ optional: Bool, _ values: String) {
    self.key = key
    self.type = type
    self.optional = optional
    options = values.split(separator: " ").map(String.init)
  }

  func shown(_ fields: ChatValue) -> Bool {
    key != "recipientTaxIdentifierValue" || fields["recipientTaxIdentifierStatus"].text == "allocated"
  }

  func valid(_ fields: ChatValue) -> Bool {
    guard shown(fields) else { return true }
    let value = fields[key].text
    if value.isEmpty { return optional && key != "recipientTaxIdentifierValue" }
    if type == "calendar" { return LedgerAddress.day(value) }
    if !options.isEmpty { return options.contains(value) }
    if key == "reason" && value.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count > 500 { return false }
    if key == "fxRate" { return CommercialFacts.positive(value, scale: 12) }
    return value.utf16.count <= 4000 && !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }
}

struct CommercialFacts {
  let credit: Bool
  let issuer: ChatValue
  let record: ChatValue
  let basis: ChatValue
  let series: [ChatValue]
  var groups: [[CommercialField]] { credit ? creditFieldGroups : invoiceFieldGroups }
  var reference: ChatValue { issuer["configuration"]["reference"] }
  var currency: String { record.atField("content.currency.value").text }

  static func positive(_ value: String, scale: Int) -> Bool {
    financeDecimal(value, scale: scale) == value && value.contains { "123456789".contains($0) }
  }

  func capacity() -> [String: String]? {
    guard credit else { return [:] }
    let lines = record["calculation"]["lines"].items
    let prior = basis["priorCredits"].items
    guard lines.count == prior.count, !lines.isEmpty, lines.count <= 1000 else { return nil }
    var remaining: [String: String] = [:]
    for line in lines {
      let id = line["lineId"].text
      guard !id.isEmpty, remaining[id] == nil, let used = prior.first(where: { $0["lineId"].text == id }),
        let total = financeDecimal(line["netAmount"].text, scale: 3).flatMap({ Decimal(string: $0) }),
        let taken = financeDecimal(used["netAmount"].text, scale: 3).flatMap({ Decimal(string: $0) }),
        total >= taken else { return nil }
      remaining[id] = NSDecimalNumber(decimal: total - taken).stringValue
    }
    return remaining
  }

  func command(_ input: ChatValue, key: String) -> ChatValue? {
    let fields = input["fields"]
    guard let selected = series.first(where: { $0.id == fields["seriesId"].text }),
      groups.joined().allSatisfy({ $0.valid(fields) }) else { return nil }
    var command: [String: ChatValue] = [
      "contractVersion": .number(1), "key": .string(key), "ledgerId": selected["ledgerId"],
      "seriesId": selected["id"], "issuer": reference
    ]
    if credit {
      guard let lines = reductions(input) else { return nil }
      command["originalInvoiceId"] = record["id"]
      command["expectedCorrectionSequence"] = basis["expectedCorrectionSequence"]
      command["issueDate"] = fields["issueDate"]
      command["reason"] = .string(fields["reason"].text.trimmingCharacters(in: .whitespacesAndNewlines))
      command["lines"] = .array(lines)
      command["correction"] = .object(answers(fields))
    } else {
      guard let facts = invoiceFacts(fields) else { return nil }
      command["draftId"] = record["id"]
      command["expectedDraftRevision"] = record["revision"]
      command["expectedDraftHash"] = basis["draftHash"]
      command["facts"] = facts
    }
    return .object(command)
  }

  private func reductions(_ input: ChatValue) -> [ChatValue]? {
    guard let available = capacity() else { return nil }
    let rows = input["lines"].items.filter { $0["selected"].yes }
    guard !rows.isEmpty, Set(rows.map { $0["lineId"].text }).count == rows.count else { return nil }
    var lines: [ChatValue] = []
    for row in rows {
      let id = row["lineId"].text
      let amount = row["netAmount"].text
      let quantity = row["quantity"].text
      guard Self.positive(amount, scale: 3), Self.positive(quantity, scale: 6),
        quantity.prefix(while: { $0 != "." }).count <= 12, let entered = Decimal(string: amount),
        let limit = available[id].flatMap({ Decimal(string: $0) }), entered <= limit else { return nil }
      lines.append(.reference(["lineId": id, "netAmount": amount, "quantity": quantity]))
    }
    return lines
  }

  private func answers(_ fields: ChatValue) -> [String: ChatValue] {
    var result: [String: ChatValue] = [:]
    for field in groups.joined() {
      let key = field.key
      if key.hasPrefix("fx") || key.hasPrefix("recipientTaxIdentifier") || ["reason", "issueDate"].contains(key) {
        continue
      }
      let value = fields[key].text
      if key == "awarenessDate" && value.isEmpty { continue }
      if field.options == ["yes", "no"] {
        result[key] = .flag(value == "yes")
      } else {
        result[key] = value.isEmpty ? .null : .string(value)
      }
    }
    return result
  }

  private func invoiceFacts(_ fields: ChatValue) -> ChatValue? {
    var facts = issuer["commercialProfile"].documentFields.merging(answers(fields)) { _, new in new }
    if issuer["appearance"]["statutoryDisclosures"] != .null {
      facts["statutoryDisclosures"] = issuer["appearance"]["statutoryDisclosures"]
    }
    let status = fields["recipientTaxIdentifierStatus"]
    var tax = ["status": status]
    if status.text == "allocated" { tax["value"] = fields["recipientTaxIdentifierValue"] }
    facts["recipientTaxIdentifier"] = .object(tax)
    let keys = ["fxSourceCurrency", "fxTargetCurrency", "fxRate", "fxRateDate"]
    facts["localTaxFx"] = .null
    if (keys + ["fxRateSource"]).contains(where: { !fields[$0].text.isEmpty }) {
      guard keys.allSatisfy({ !fields[$0].text.isEmpty }) else { return nil }
      let code = issuer["configuration"]["issuingCountryCode"].text
      let country = invoiceCountries.first { $0.code == code }
      let method = code == "GB" ? facts["ukVatFxMethod"]?.text ?? "other" : country?.method ?? "ecb"
      let entered = fields["fxRateSource"].text.trimmingCharacters(in: .whitespacesAndNewlines)
      let label = country?.rateSource ?? ""
      facts["localTaxFx"] = .object([
        "method": .string(method), "sourceCurrency": fields["fxSourceCurrency"],
        "targetCurrency": fields["fxTargetCurrency"], "sourceUnits": .string("1"), "targetUnits": fields["fxRate"],
        "effectiveDate": fields["fxRateDate"],
        "sourceReference": .string(!entered.isEmpty ? entered : label.isEmpty ? "Central bank rate" : label)
      ])
    }
    return .object(facts)
  }
}
