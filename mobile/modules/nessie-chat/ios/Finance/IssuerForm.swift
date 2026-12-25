import Foundation

struct IssuerCountry {
  let code: String
  let registration: String
  let vat: String
  let tax: String
  let disclosures: [String]

  init(_ code: String, _ registration: String, _ vat: String, _ tax: String, _ fields: String) {
    self.code = code
    self.registration = registration
    self.vat = vat
    self.tax = tax
    disclosures = fields.split(separator: " ").map(String.init)
  }
}

private func issuerPolicy(_ name: String, modern: Bool = false) -> ChatValue {
  .object(["id": .string("native-" + name), "version": .string(modern ? "2026-12-20.v2" : "2026-11-08.v1")])
}

private func issuerRules(_ value: String, _ config: ChatValue) -> (ChatValue, ChatValue) {
  if value == "retained" { return (config["ruleset"], config["retentionPolicy"]) }
  if value.isEmpty { return (.null, .null) }
  let modern = value.hasPrefix("v2:")
  let country = String(value.suffix(2)).lowercased()
  return (
    issuerPolicy(country + (modern ? "-eu-uk-invoicing" : "-domestic-b2b"), modern: modern),
    issuerPolicy(country + (modern ? "-statutory-retention-2026" : "-company-retention-floor"), modern: modern)
  )
}

private func issuerRuleName(_ config: ChatValue) -> String {
  for code in ["", "GB", "CZ"] + issuerCountries.map({ "v2:" + $0.code }) {
    let pair = issuerRules(code, config)
    if pair.0 == config["ruleset"], pair.1 == config["retentionPolicy"] { return code }
  }
  return "retained"
}

struct IssuerForm {
  static let payment = [
    "bankAccountHolder", "bankName", "iban", "bic", "ukSortCode", "ukAccountNumber", "czAccountNumber",
    "paymentReferencePrefix", "paymentInstructions"
  ]
  static let disclosures = [
    "tradingName", "registerEntry", "placeOfRegistration", "managingDirectors", "shareCapital", "taxOffice",
    "latePaymentTerms", "soleShareholderNotice", "smallBusinessExemptionNotice", "website", "phone"
  ]
  static let switches = ["showLineNumbers", "showUnitPrice", "showDiscountColumn", "showTaxBreakdown",
                         "showPaymentDetails"]
  static let notes = ["defaultTerms", "headerNote", "footerNote"]
  static let defaults: [String: ChatValue] = [
    "template": .string("classic"), "accentColor": .string("#152235"), "paperSize": .string("A4"),
    "logoPlacement": .string("left"), "logoSize": .string("medium"), "documentLocale": .null, "logo": .null
  ]
  static let profile = [
    "legalForm": "legalForm", "establishedCountry": "issuerEstablishedCountryCode", "territory": "territory",
    "regime": "regime", "enterpriseSizeTier": "enterpriseSizeTier", "ukVatFxMethod": "ukVatFxMethod",
    "vatStatus": "vatStatus", "vatFrom": "vatStatusValidFrom", "contact": "issuerContact",
    "registerEntry": "czechRegisterEntry"
  ]
  static let address = ["locality": "locality", "region": "region", "postalCode": "postalCode",
                        "addressCountry": "countryCode"]
  let base: ChatValue
  let form: ChatValue
  func text(_ key: String) -> String { form[key].text.trimmingCharacters(in: .whitespacesAndNewlines) }

  static func fields(_ base: ChatValue) -> ChatValue {
    let config = base["configuration"]
    let business = config["business"]
    let address = business["postalAddress"]
    let profile = base["commercialProfile"]
    let basis = profile["ukTaxPointBasis"]
    var fields = appearanceFields(base)
    for (key, name) in self.profile where profile[name] != .null { fields[key] = profile[name] }
    for (key, name) in self.address { fields[key] = address[name] }
    for (index, line) in address["lines"].items.enumerated() { fields["address\(index + 1)"] = line }
    for key in ["registrations", "taxRegistrations"] { fields[key] = .array(business[key].items) }
    fields["legalName"] = business["legalName"]
    fields["country"] = config["issuingCountryCode"]
    fields["currency"] = config["defaultCurrencyCode"]
    fields["rules"] = .string(issuerRuleName(config))
    fields["vatUntil"] = profile["vatStatusValidThrough"]
    fields["vatEnd"] = end(profile, "vatStatusValidThrough")
    fields["ukMethod"] = basis["method"]
    fields["ukFrom"] = basis["validFrom"]
    fields["ukUntil"] = basis["validThrough"]
    fields["ukEnd"] = end(basis, "validThrough")
    return .object(fields)
  }

  private static func end(_ value: ChatValue, _ name: String) -> ChatValue {
    guard let date = value.documentFields[name] else { return .string("") }
    return .string(date == .null ? "open" : "dated")
  }

  private static func appearanceFields(_ base: ChatValue) -> [String: ChatValue] {
    let style = base["appearance"]
    let pay = style["paymentDetails"]
    let extra = style["statutoryDisclosures"] == .null
      ? base["commercialProfile"]["statutoryDisclosures"] : style["statutoryDisclosures"]
    var fields = defaults
    for key in defaults.keys where style[key] != .null { fields[key] = style[key] }
    for key in notes { fields[key] = style[key] }
    for key in switches { fields[key] = .flag(style == .null || style[key].yes) }
    for key in payment { fields[key] = pay[key == "bankAccountHolder" ? "accountHolder" : key] }
    for key in disclosures { fields[key] = extra[key] }
    for key in ["fTaxApproved", "inLiquidation"] { fields[key] = .flag(extra[key].yes) }
    let days = style["defaultDueDays"]
    fields["defaultDueDays"] = .string(style == .null ? "14" : days == .null ? "" : String(days.count))
    return fields
  }

  private func optional(_ key: String) -> ChatValue? { text(key).isEmpty ? nil : .string(text(key)) }

  private var statutory: ChatValue {
    var output = [String: ChatValue]()
    for key in Self.disclosures { output[key] = optional(key) }
    for key in ["inLiquidation", "fTaxApproved"] where form[key].yes { output[key] = .flag(true) }
    return output.isEmpty ? .null : .object(output)
  }

  private var paymentDetails: ChatValue {
    var output = [String: ChatValue]()
    for key in Self.payment where !text(key).isEmpty {
      let raw = text(key)
      let value = ["iban", "bic"].contains(key) ? raw.filter { !$0.isWhitespace }.uppercased() : raw
      output[key == "bankAccountHolder" ? "accountHolder" : key] = .string(value)
    }
    return output.isEmpty ? .null : .object(output)
  }

  func appearance() -> ChatValue {
    var data = Self.defaults
    for key in Self.defaults.keys where form[key] != .null { data[key] = form[key] }
    for key in Self.switches { data[key] = .flag(form[key].yes) }
    for key in Self.notes { data[key] = optional(key) ?? .null }
    data["accentColor"] = optional("accentColor") ?? .string("#152235")
    data["documentLocale"] = optional("documentLocale") ?? .null
    data["schemaVersion"] = .number(1)
    data["defaultDueDays"] = Int(text("defaultDueDays")).map { .number(Double($0)) } ?? .null
    data["paymentDetails"] = paymentDetails
    data["statutoryDisclosures"] = statutory
    return .object(data)
  }

  private func commercial() throws -> ChatValue {
    let saved = base["commercialProfile"]
    var output = saved.documentFields
    for (key, name) in Self.profile {
      if key == "registerEntry", text(key).isEmpty, saved.documentFields[name] == .null { continue }
      output[name] = optional(key)
    }
    output["statutoryDisclosures"] = statutory == .null ? nil : statutory
    output["vatStatusValidThrough"] = text("vatEnd").isEmpty ? nil : text("vatEnd") == "open" ? .null : form["vatUntil"]
    if !text("ukMethod").isEmpty {
      let proof = saved["ukTaxPointBasis"]["evidenceReference"]
      guard proof != .null, !text("ukEnd").isEmpty else { throw URLError(.cannotParseResponse) }
      output["ukTaxPointBasis"] = .object([
        "method": form["ukMethod"], "validFrom": form["ukFrom"], "evidenceReference": proof,
        "validThrough": text("ukEnd") == "open" ? .null : form["ukUntil"]
      ])
    } else if saved["ukTaxPointBasis"] != .null { output.removeValue(forKey: "ukTaxPointBasis") }
    return output.isEmpty ? .null : .object(output)
  }

  private func business() -> ChatValue {
    var fields = [String: ChatValue]()
    var address = [String: ChatValue]()
    for (key, field) in Self.address { address[field] = optional(key) }
    let lines = (1...4).compactMap { optional("address" + String($0)) }
    if !lines.isEmpty { address["lines"] = .array(lines) }
    if !address.isEmpty { fields["postalAddress"] = .object(address) }
    fields["legalName"] = optional("legalName")
    for key in ["registrations", "taxRegistrations"] {
      fields[key] = .array(form[key].items.map { row in
        .object(row.documentFields.mapValues { .string($0.text.trimmingCharacters(in: .whitespacesAndNewlines)) })
      })
    }
    return .object(fields)
  }

  func command(_ scope: ChatValue, key: String) throws -> ChatValue {
    let original = base["configuration"]
    let version = original["reference"]["configurationVersion"].count
    let reference = scope["reference"].settingField("configurationVersion", .number(Double(version + 1)))
    let policies = issuerRules(text("rules"), original)
    let configuration = ChatValue.object([
      "reference": reference, "business": business(), "schemaVersion": .number(1),
      "issuingCountryCode": optional("country") ?? .null, "defaultCurrencyCode": optional("currency") ?? .null,
      "ruleset": policies.0, "retentionPolicy": policies.1
    ])
    var data: [String: ChatValue] = [
      "configuration": configuration, "contractVersion": .number(1),
      "expectedConfigurationVersion": .number(Double(version)),
      "ledgerId": scope["ledgerId"], "key": .string(key), "commercialProfile": try commercial()
    ]
    let style = appearance()
    if base["appearance"] != .null || style != IssuerForm(base: .null, form: Self.fields(.null)).appearance() {
      data["appearance"] = style
    }
    return .object(data)
  }

  static func series(_ scope: ChatValue, key: String) -> ChatValue {
    let draft = scope["series"]
    return .object([
      "contractVersion": .number(1), "key": .string(key), "ledgerId": scope["ledgerId"],
      "seriesId": .string(UUID().uuidString.lowercased()), "issuer": scope["reference"],
      "kind": draft["kind"], "prefix": .string(draft["prefix"].text), "firstNumber": draft["firstNumber"],
      "numberingPolicy": issuerPolicy("issuer-series-no-reuse")
    ])
  }
}
