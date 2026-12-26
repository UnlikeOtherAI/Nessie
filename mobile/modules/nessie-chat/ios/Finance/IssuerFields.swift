import NessieUI
import SwiftUI

func issuerCopy(_ key: String, _ args: [String: String] = [:]) -> String {
  financeCopy("financeNativeIssuer." + key, args)
}

func issuerRegion(_ code: String) -> String {
  chatLocale().localizedString(forRegionCode: code) ?? code
}

func issuerLabel(_ key: String) -> String {
  let style = IssuerForm.switches + ["template", "logoSize", "logoPlacement", "paperSize",
                                     "accentColor", "documentLocale"]
  return issuerCopy((style.contains(key) ? "appearance." : "fields.") + key)
}

func issuerOption(_ key: String, _ value: String) -> String {
  if value.isEmpty { return issuerCopy("missing") }
  switch key {
  case "addressCountry", "country", "establishedCountry": return issuerRegion(value)
  case "currency", "paperSize": return value
  case "documentLocale": return chatLocale().localizedString(forIdentifier: value) ?? value
  case "rules" where value != "retained":
    let newer = value.hasPrefix("v2:")
    let code = String(value.suffix(2))
    let dates = (issuerRuleDates[newer ? "v2" : "v1"] ?? "").split(separator: " ").map { financeDate(String($0)) }
    return issuerCopy(newer ? "countryRules" : "options.rules." + code, [
      "country": issuerRegion(code), "code": code, "from": dates.first ?? "", "through": dates.last ?? ""
    ])
  case "template": return issuerCopy("appearance.templates." + value)
  case "logoPlacement": return issuerCopy("appearance.placements." + value)
  case "logoSize": return issuerCopy("appearance.sizes." + value)
  default: return issuerCopy("options." + key + "." + value)
  }
}

/// The web's accent presets.
private let issuerAccents = ["#152235", "#0F4C81", "#0D6E52", "#7C2D12", "#4C1D95", "#1F2937"]

struct IssuerFields: View {
  let read: IssuerRead
  @ObservedObject var journal: IssuerJournal
  let keys: [String]
  var errors: Set<String> = []
  var series = false
  private var model: ChatValue { series ? journal.state["series"] : journal.form }

  var body: some View {
    ForEach(keys, id: \.self) { key in
      field(key).disabled(!read.admin || !journal.editable || locked(key))
      if errors.contains(key) { NessieNotice(issuerCopy("invalidField")) }
    }
  }

  private func locked(_ key: String) -> Bool {
    if key == "ukMethod" {
      return journal.state.atField("base.commercialProfile.ukTaxPointBasis.evidenceReference") == .null
    }
    return read.entity != .null && ["country", "establishedCountry", "currency"].contains(key)
  }

  private func change(_ key: String, _ value: ChatValue) {
    let fields = key == "country" ? IssuerForm.countryDefaults(value.text) : [key: value]
    journal.change(read, fields: fields, series: series)
  }

  private func options(_ key: String, _ values: String) -> [NessieOption<String>] {
    let saved = model[key].text
    let bound = read.entity["countryCode"].text
    var choices = values.split(separator: " ").map(String.init)
    if key == "rules" {
      choices = choices.filter {
        $0 == saved || ($0 != "retained" && (bound.isEmpty || $0.hasSuffix(bound)))
      }
    }
    var result = choices.map { NessieOption($0, issuerOption(key, $0)) }
    if !saved.isEmpty && !choices.contains(saved) {
      result.insert(NessieOption(saved, issuerCopy("retainedUnsupported") + " · " + saved), at: 0)
    }
    if key == "documentLocale" {
      let locale = invoiceCountries.first { $0.code == model["country"].text }?.locale ?? "en-GB"
      result.insert(NessieOption("", issuerCopy("appearance.localeDefault", ["locale": locale])), at: 0)
    } else if !["template", "logoPlacement", "logoSize", "paperSize"].contains(key) {
      result.insert(NessieOption("", issuerCopy("missing")), at: 0)
    }
    return result
  }

  private func accents(_ label: String) -> some View {
    NessieColorPicker(
      label, value: model["accentColor"].text.isEmpty ? "#152235" : model["accentColor"].text,
      swatches: issuerAccents.map { NessieSwatch($0, name: $0) },
      onChange: { change("accentColor", .string($0)) })
  }

  @ViewBuilder private func field(_ key: String) -> some View {
    let label = issuerLabel(key)
    let text = Binding(get: { model[key].text }, set: { change(key, .string($0)) })
    if ["ukFrom", "ukUntil", "vatFrom", "vatUntil"].contains(key) {
      FinanceDayInput(label: label, value: text, required: key != "vatFrom")
    } else if (IssuerForm.switches + ["inLiquidation", "fTaxApproved"]).contains(key) {
      NessieSwitchRow(label, isOn: Binding(get: { model[key].yes }, set: { change(key, .flag($0)) }))
    } else {
      NessieFormField(label) {
        if key == "accentColor" {
          accents(label)
        } else if let values = issuerOptions[key] {
          NessieSelect(label, selection: text, options: options(key, values))
        } else if ["paymentInstructions", "defaultTerms", "footerNote"].contains(key) {
          NessieTextArea(label, text: text)
        } else { NessieTextField(label, text: text) }
      }
    }
  }
}

struct IssuerIdentity: View {
  let read: IssuerRead
  @ObservedObject var journal: IssuerJournal
  let errors: Set<String>
  private var editable: Bool { read.admin && journal.editable }
  private var commercial: [String] {
    let form = journal.model
    let code = form.text("country")
    let disclosures = issuerCountries.first { $0.code == code }?.disclosures ?? []
    var keys = ["contact", "phone", "website", "registerEntry"]
    for key in ["placeOfRegistration", "managingDirectors", "shareCapital", "taxOffice",
                "latePaymentTerms", "soleShareholderNotice"] {
      if disclosures.contains(key) || !form.text(key).isEmpty || (key == "placeOfRegistration" && code == "GB") {
        keys.append(key)
      }
    }
    if form.text("vatStatus") == "non_registered" || !form.text("smallBusinessExemptionNotice").isEmpty {
      keys.append("smallBusinessExemptionNotice")
    }
    if code == "SE" || journal.form["fTaxApproved"].yes { keys.append("fTaxApproved") }
    return keys + ["inLiquidation"]
  }

  var body: some View {
    NessieSection(issuerCopy("identity")) {
      IssuerFields(read: read, journal: journal, keys: [
        "legalName", "tradingName", "legalForm", "address1", "address2", "address3", "address4",
        "locality", "region", "postalCode", "addressCountry"
      ], errors: errors)
    }
    registrations("registrations")
    registrations("taxRegistrations")
    NessieSection(issuerCopy("commercial")) {
      IssuerFields(read: read, journal: journal, keys: commercial, errors: errors)
    }
  }

  private func edit(_ key: String, _ update: (inout [ChatValue]) -> Void) {
    var rows = journal.form[key].items
    update(&rows)
    journal.change(read, fields: [key: .array(rows)])
  }

  private func registrations(_ key: String) -> some View {
    let rows = journal.form[key].items
    return NessieSection(issuerLabel(key)) {
      ForEach(rows.indices, id: \.self) { index in
        let number = ["number": String(index + 1)]
        ForEach(["scheme", "value"], id: \.self) { part in
          let label = issuerCopy("registration." + part, number)
          NessieFormField(label) {
            NessieTextField(label, text: Binding(get: { rows[index][part].text }, set: { value in
              edit(key) { list in
                if list.indices.contains(index) { list[index] = list[index].settingField(part, .string(value)) }
              }
            }))
          }
        }
        if read.admin {
          NessieButton(issuerCopy("registration.remove", number)) {
            edit(key) { if $0.indices.contains(index) { $0.remove(at: index) } }
          }
        }
      }
      if errors.contains(key) { NessieNotice(issuerCopy("invalidField")) }
      if read.admin && rows.count < 20 {
        NessieButton(issuerCopy("registration.add")) {
          edit(key) { $0.append(.object(["scheme": .string(""), "value": .string("")])) }
        }
      }
    }.disabled(!editable)
  }
}
