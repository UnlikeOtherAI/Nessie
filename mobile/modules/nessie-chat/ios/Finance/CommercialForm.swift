import NessieUI
import SwiftUI

extension CommercialField {
  var label: String { commercialCopy("fields." + key) }

  func name(_ value: String) -> String {
    if value.isEmpty { return commercialCopy("notRecorded") }
    if type == "country" { return chatLocale().localizedString(forRegionCode: value) ?? value }
    if type == "calendar" { return financeDate(value) }
    return type == "choice" ? commercialCopy("options." + value) : value
  }
}

struct CommercialForm: View {
  let facts: CommercialFacts
  @Binding var step: Int
  @Binding var input: ChatValue
  let check: () -> Void
  private var fields: ChatValue { input["fields"] }
  private var group: [CommercialField] { facts.groups[step] }
  private var complete: Bool {
    facts.series.contains { $0.id == fields["seriesId"].text } && group.allSatisfy { $0.valid(fields) }
  }

  private func binding(_ path: String) -> Binding<String> {
    Binding(get: { input.atField(path).text }, set: { input = input.settingField(path, .string($0)) })
  }

  var body: some View {
    NessieSection(commercialCopy(facts.credit ? "creditTitle" : "invoiceTitle")) {
      if step == 0 {
        NessieNotice(commercialCopy(facts.credit ? "supportedCredit" : "supportedInvoice"))
        NessieFormField(commercialCopy("series"), isRequired: true) {
          NessieSelect(commercialCopy("choose"), selection: binding("fields.seriesId"),
                       options: [NessieOption("", commercialCopy("choose"))] + facts.series.map { series in
            let prefix = series["prefix"].text
            return NessieOption(series.id, prefix.isEmpty ? commercialCopy("numberOnlySeries") : prefix)
          })
        }
      }
      NessieNotice(commercialCopy("rawInputHint"))
      ForEach(group, id: \.key) { field in
        if field.shown(fields) { editor(field) }
      }
    }
    if facts.credit && step == 0 { reductions }
    NessieSection {
      if step > 0 { NessieButton(commercialCopy("back")) { step -= 1 } }
      if step + 1 < facts.groups.count {
        NessieButton(commercialCopy("next"), variant: .primary) { step += 1 }.disabled(!complete)
      } else {
        NessieButton(commercialCopy("checkReview"), variant: .primary, action: check).disabled(!complete)
      }
    }
  }

  @ViewBuilder private func editor(_ field: CommercialField) -> some View {
    let value = binding("fields." + field.key)
    let required = !field.optional || field.key == "recipientTaxIdentifierValue"
    if field.type == "calendar" {
      FinanceDayInput(label: field.label, value: value, required: required)
    } else {
      NessieFormField(field.label, isRequired: required) {
        if field.options.isEmpty {
          NessieTextField(field.label, text: value)
        } else {
          NessieSelect(commercialCopy("choose"), selection: value,
                       options: [NessieOption("", commercialCopy("choose"))] + field.options.map {
            NessieOption($0, field.name($0))
          })
        }
      }
    }
  }

  @ViewBuilder private var reductions: some View {
    let capacity = facts.capacity() ?? [:]
    let lines = facts.record["content"]["lines"].items
    NessieSection(commercialCopy("reductionLines")) {
      NessieNotice(commercialCopy("reductionHint"))
      ForEach(lines.indices, id: \.self) { index in
        let line = lines[index]
        let id = line["lineId"].text
        if let amount = capacity[id], CommercialFacts.positive(amount, scale: 3) {
          let path = "lines." + String(index)
          let selected = input.atField(path + ".selected").yes
          NessieNotice(commercialCopy("remainingNet", ["currency": facts.currency, "amount": amount]),
                       title: line["description"]["value"].text)
          NessieSwitchRow(commercialCopy("selectLine"), isOn: Binding(get: { selected }, set: { enabled in
            input = input.settingField(path + ".lineId", .string(id)).settingField(path + ".selected", .flag(enabled))
          }))
          if selected {
            NessieTextField(commercialCopy("reductionNet"), text: binding(path + ".netAmount"))
            NessieTextField(commercialCopy("quantity"), text: binding(path + ".quantity"))
          }
        }
      }
    }
  }
}

struct DocumentAmounts: View {
  let calculation: ChatValue

  var body: some View {
    ForEach(["netAmount", "taxAmount", "grossAmount"], id: \.self) { key in
      NessieValueRow(commercialCopy(key), value: financeAmount(calculation, amount: calculation[key].text))
    }
  }
}

struct CommercialSummary: View {
  let facts: CommercialFacts
  let fields: ChatValue
  let command: ChatValue
  let review: ChatValue
  private var content: ChatValue { facts.record["content"] }

  var body: some View {
    NessieSection(commercialCopy(facts.credit ? "creditTitle" : "invoiceTitle")) {
      party("issuer", facts.issuer.atField("configuration.business.legalName").text)
      party("billTo", content.atField("billTo.commercial.legalName.value").text)
      party("payer", content.atField("payer.commercial.legalName.value").text)
      NessieNotice(commercialCopy("immutableCommercial"))
      if facts.credit {
        NessieNotice(commercialCopy("originalInvoice", ["number": facts.record["number"].text]))
      } else {
        NessieNotice(commercialCopy("savedRevision", ["revision": String(facts.record["revision"].count)]))
      }
      let day = facts.credit ? command["issueDate"].text : content.atField("issueDate.value").text
      party("fields.issueDate", financeDate(day))
      party("dueDate", financeDate(content.atField("dueDate.value").text))
    }
    issuer
    amounts
    NessieSection(commercialCopy("reviewFacts")) {
      if let series = facts.series.first(where: { $0.id == fields["seriesId"].text }) {
        let name = series["prefix"].text
        party("series", name.isEmpty ? commercialCopy("numberOnlySeries") : name)
      }
      ForEach(Array(facts.groups.joined()), id: \.key) { field in
        if field.shown(fields) { NessieValueRow(field.label, value: field.name(fields[field.key].text)) }
      }
      NessieNotice(commercialCopy("noCustomerAvailability"))
      if facts.credit { NessieNotice(commercialCopy("recognitionPending")) }
    }
  }

  private func party(_ key: String, _ value: String) -> some View {
    NessieValueRow(commercialCopy(key), value: value.isEmpty ? commercialCopy("notRecorded") : value)
  }

  private var issuer: some View {
    let profile = facts.issuer["commercialProfile"]
    let keys = ["legalForm", "issuerEstablishedCountryCode", "territory", "regime", "vatStatus",
                "vatStatusValidFrom", "vatStatusValidThrough", "issuerContact", "czechRegisterEntry"]
    let code = facts.issuer["configuration"]["issuingCountryCode"].text
    return NessieSection(commercialCopy("issuerFacts")) {
      NessieNotice(commercialCopy("issuerFactsHint"))
      ForEach(keys, id: \.self) { key in
        let type = key == keys[1] ? "country" : keys.prefix(5).contains(key) ? "choice" : "text"
        let field = CommercialField(key, type, true, "")
        NessieValueRow(field.label, value: field.name(profile[key].text))
      }
      if code == "GB" {
        let policy = profile["ukTaxPointBasis"] == .null ? "datedTaxPointMissing" : "datedTaxPointRecorded"
        NessieNotice(commercialCopy(policy))
      } else if code == "CZ" { NessieNotice(commercialCopy("responsibilityAdmission")) }
    }
  }

  private var amounts: some View {
    let calculation = review["calculation"]
    let lines = facts.credit ? command["lines"].items : calculation["lines"].items
    return NessieSection(commercialCopy(facts.credit ? "enteredReductions" : "reviewAmounts")) {
      ForEach(lines.indices, id: \.self) { index in
        let row = lines[index]
        let line = content["lines"].items.first { $0["lineId"] == row["lineId"] } ?? .null
        let quantity = facts.credit ? row["quantity"].text : line["quantity"]["value"].text
        NessieNotice(commercialCopy("reviewQuantity", ["quantity": quantity]), title: line["description"]["value"].text)
        if facts.credit {
          party("reductionNet", facts.currency + " " + row["netAmount"].text)
        } else {
          NessieNotice(commercialCopy("lineNetGross", ["currency": facts.currency,
                        "net": row["netAmount"].text, "gross": row["grossAmount"].text]))
        }
      }
      if facts.credit {
        NessieNotice(commercialCopy("creditEvaluationPending"))
      } else { DocumentAmounts(calculation: calculation) }
    }
  }
}
