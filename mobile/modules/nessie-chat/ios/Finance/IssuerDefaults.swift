import Foundation

extension IssuerForm {
  static func countryDefaults(_ code: String) -> [String: ChatValue] {
    guard let spec = invoiceCountries.first(where: { $0.code == code }) else { return ["country": .string(code)] }
    var patch: [String: ChatValue] = [
      "country": .string(code), "addressCountry": .string(code), "currency": .string(spec.currency),
      "establishedCountry": .string(code), "rules": .string("v2:" + code), "territory": .string(spec.territory),
      "regime": .string("ordinary"), "documentLocale": .string("")
    ]
    if code != "GB" {
      for key in ["ukMethod", "ukFrom", "ukUntil"] { patch[key] = .string("") }
      patch["ukEnd"] = .string("open")
    }
    return patch
  }

  private func legalForm(_ entity: ChatValue) -> String {
    let kind = entity["entityKind"].text
    let form = entity["legalForm"].text.lowercased().replacingOccurrences(of: ".", with: "")
    switch entity["countryCode"].text {
    case "GB":
      if kind == "sole_trader" { return "uk_sole_trader" }
      if kind == "partnership" { return "uk_llp" }
      return form == "plc" ? "uk_plc" : "uk_private_limited"
    case "CZ":
      if kind == "sole_trader" { return "cz_osvc" }
      return form == "as" ? "cz_as" : "cz_sro"
    default:
      if ["sole_trader", "partnership", "branch"].contains(kind) { return "eu_" + kind }
      return ["ag", "plc", "sa", "nv", "spa", "as"].contains(form) ? "eu_public_limited" : "eu_private_limited"
    }
  }

  func prefill(_ entity: ChatValue, touched: ChatValue) -> [String: ChatValue] {
    let code = entity["countryCode"].text
    let spec = issuerCountries.first { $0.code == code }
    var patch = Self.countryDefaults(code).filter { !$0.key.hasPrefix("uk") }
    patch["legalName"] = entity["name"]
    patch["bankAccountHolder"] = entity["name"]
    patch["currency"] = entity["currency"]
    patch["documentLocale"] = .string(invoiceCountries.first { $0.code == code }?.locale ?? "")
    patch["legalForm"] = .string(legalForm(entity))
    let registered = entity["vatRegistered"].yes || !entity["vatNumber"].text.isEmpty
    patch["vatStatus"] = .string(registered ? "registered" : "non_registered")
    func number(_ name: String, _ scheme: String) -> ChatValue? {
      if entity[name].text.isEmpty { return nil }
      return .object(["scheme": .string(scheme), "value": entity[name]])
    }
    let company = number("companyRegistrationNumber", spec?.registration ?? "company_number")
    let tax = [number("vatNumber", spec?.vat ?? "vat"), number("taxId", spec?.tax ?? "tax_id")].compactMap { $0 }
    if let company { patch["registrations"] = .array([company]) }
    if !tax.isEmpty { patch["taxRegistrations"] = .array(tax) }
    return patch.filter { key, _ in
      !touched.items.contains(.string(key)) && text(key).isEmpty && form[key].items.isEmpty
    }
  }

  static func seriesErrors(_ value: ChatValue) -> Set<String> {
    var errors = Set<String>()
    if !["invoice", "credit"].contains(value["kind"].text) { errors.insert("kind") }
    if value["prefix"].text.range(of: #"\A[A-Z0-9/-]{0,32}\z"#, options: .regularExpression) == nil {
      errors.insert("prefix")
    }
    if !FinanceCommitment.sequence(value["firstNumber"].text) { errors.insert("firstNumber") }
    return errors
  }

  var errors: Set<String> {
    var errors = Set<String>()
    let invalid: (ChatValue) -> Bool = { row in
      ["scheme", "value"].contains {
        !(1...500).contains(row[$0].text.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count)
      }
    }
    for key in ["registrations", "taxRegistrations"] where form[key].items.contains(where: invalid) {
      errors.insert(key)
    }
    if text("vatEnd") == "dated", text("vatUntil").isEmpty { errors.insert("vatUntil") }
    if text("vatEnd") == "dated", text("vatFrom") > text("vatUntil") { errors.insert("vatUntil") }
    if !text("ukMethod").isEmpty {
      if text("ukFrom").isEmpty { errors.insert("ukFrom") }
      if text("ukEnd").isEmpty { errors.insert("ukEnd") }
      if text("ukEnd") == "dated", text("ukUntil").isEmpty || text("ukUntil") < text("ukFrom") {
        errors.insert("ukUntil")
      }
    }
    let limits = ["paymentReferencePrefix": 40, "paymentInstructions": 1000, "defaultTerms": 2000,
                  "footerNote": 2000, "headerNote": 300, "phone": 200, "website": 200, "taxOffice": 200,
                  "tradingName": 200, "shareCapital": 200, "placeOfRegistration": 200,
                  "soleShareholderNotice": 200, "bankAccountHolder": 200, "bankName": 200]
    for key in form.documentFields.keys where text(key).utf16.count > (limits[key] ?? 500) { errors.insert(key) }
    let patterns = ["accentColor": "#[0-9a-fA-F]{6}", "iban": "[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}",
                    "bic": "[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?", "ukSortCode": "[0-9]{2}-?[0-9]{2}-?[0-9]{2}",
                    "ukAccountNumber": "[0-9]{8}", "czAccountNumber": "([0-9]{1,6}-)?[0-9]{1,10}/[0-9]{4}",
                    "defaultDueDays": "[0-9]{1,3}"]
    for (key, pattern) in patterns where !text(key).isEmpty {
      let value = ["iban", "bic"].contains(key) ? text(key).filter { !$0.isWhitespace }.uppercased() : text(key)
      if value.range(of: "\\A" + pattern + "\\z", options: .regularExpression) == nil { errors.insert(key) }
    }
    if (Int(text("defaultDueDays")) ?? 0) > 365 { errors.insert("defaultDueDays") }
    return errors
  }
}
