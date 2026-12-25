import NessieUI
import SwiftUI

struct DraftFields: View {
  let session: FinanceSession
  @Binding var buffer: DraftBuffer
  let tab: String
  let editable: Bool
  let current: () -> Bool
  let pick: (String) -> Void
  let issues: [String: String]

  private var raw: ChatValue { buffer.content.raw }

  @ViewBuilder var body: some View {
    if tab == "parties" {
      if buffer.suggestion != .null && raw["billTo"] == .null && editable { suggestion }
      ForEach(DraftContent.slots, id: \.self) { slot in
        if slot == "billTo" || raw["billTo"] != .null { party(slot) }
      }
      if raw["billTo"] != .null {
        NessieSection(draftCopy("serviceLocation")) {
          NessieNotice(draftCopy("serviceHint"))
          address("serviceLocation")
        }
      }
    } else if raw["billTo"] == .null {
      NessieEmptyState(draftCopy("chooseFirst"))
    } else if tab == "document" {
      document
    } else if tab == "lines" {
      lines
    }
  }

  /// A draft started from a client's list takes that client by itself once it is read, as the web's does.
  private var suggestion: some View {
    let link = CustomerLink(reference: buffer.suggestion.documentFields.mapValues(\.text))
    return DraftCustomer(session: session, link: link) { row, valid in
      NessieSpinner().task(id: row.id) {
        guard valid(), current(), buffer.suggestion != .null else { return }
        buffer.content.select("billTo", role: row.data["role"].text, reference: buffer.suggestion)
        buffer.suggestion = .null
      }
    }
  }

  private func party(_ slot: String) -> some View {
    let item = raw[slot]
    return NessieSection(draftCopy(slot)) {
      NessieNotice(draftCopy((editable ? "partyHint." : "readOnlyPartyHint.") + slot))
      if editable {
        NessieButton(draftCopy("chooseParty")) { pick(slot) }
        if slot != "billTo", item != .null {
          NessieButton(draftCopy("clearParty")) { buffer.content.select(slot, role: "", reference: .null) }
        }
      }
      if item == .null {
        NessieNotice(draftCopy("noParty"))
      } else {
        let link = CustomerLink(reference: item["reference"].documentFields.mapValues(\.text))
        DraftCustomer(session: session, link: link, expectedRole: item["role"].text) { row, valid in
          NessieValueRow(draftCopy("currentClient"), value: row.name.isEmpty ? customerCopy("unnamedClient") : row.name)
          NessieButton(customerCopy("openClient")) { if current() && valid() { session.open(link.crm) } }
          if editable { suggestions(row, slot: slot, valid: valid) }
        }
        if slot == "deliveryContact" {
          ForEach(["name", "email", "phone"], id: \.self) { key in field(slot + "." + key, key) }
        } else {
          commercial(slot + ".commercial")
        }
      }
    }
  }

  @ViewBuilder private func suggestions(_ row: CustomerRow, slot: String, valid: @escaping () -> Bool) -> some View {
    if !row.name.isEmpty {
      NessieButton(draftCopy("copyName")) {
        if current() && valid() {
          let path = slot == "deliveryContact" ? slot + ".name" : slot + ".commercial.legalName"
          copy(row, field: "displayName", value: row.name, path: path)
        }
      }
    }
    if slot == "deliveryContact" {
      let hidden = Set(row.data["redactedKeys"].items.map(\.text))
      let visible = row.data["contactFields"].items.filter {
        ["email", "phone"].contains($0["type"].text) && !hidden.contains($0["key"].text)
      }
      ForEach(visible.indices, id: \.self) { index in
        let field = visible[index]
        let values = field["value"].items.map(\.text) + [field["value"].text]
        ForEach(values.indices, id: \.self) { position in
          if !values[position].isEmpty {
            NessieButton(draftCopy("copyContact", ["value": values[position]])) {
              if current() && valid() {
                copy(row, field: field["key"].text, value: values[position], path: slot + "." + field["type"].text)
              }
            }
          }
        }
      }
    }
  }

  private func copy(_ row: CustomerRow, field: String, value: String, path: String) {
    let origin: ChatValue = .object([
      "kind": .string("crm"), "reference": row.data["reference"], "fieldKey": .string(field),
      "recordVersion": row.data["recordVersion"], "authorityVersion": row.origin["authorityVersion"],
      "schemaVersion": row.data["schemaVersion"], "observedAt": row.origin["observedAt"]
    ])
    buffer.content.raw = raw.settingField(path, .object(["value": .string(value), "source": origin]))
  }

  private func binding(_ path: String) -> Binding<String> {
    Binding(get: { buffer.content[path] }, set: { if current() && editable { buffer.content[path] = $0 } })
  }

  @ViewBuilder private func field(_ path: String, _ key: String) -> some View {
    let name = draftCopy("fields." + key)
    let kind = raw.atField(path)["source"]["kind"].text
    let help = ["entered", "crm", "file"].contains(kind) ? draftCopy("provenance." + kind) : nil
    if editable {
      NessieFormField(name, isRequired: path.hasPrefix("lines."), help: help, error: error(path)) {
        if key == "terms" { NessieTextArea(name, text: binding(path)) } else {
          NessieTextField(name, text: binding(path))
        }
      }
    } else if !buffer.content[path].isEmpty {
      NessieValueRow(name, value: buffer.content[path])
      if let help { NessieNotice(help) }
    }
  }

  private func error(_ path: String) -> String? {
    issues[path].map { draftCopy("validation." + $0) }
  }

  @ViewBuilder private func commercial(_ owner: String) -> some View {
    ForEach(DraftContent.commercial, id: \.self) { key in field(owner + "." + key, key) }
    address(owner)
  }

  @ViewBuilder private func address(_ owner: String) -> some View {
    ForEach(DraftContent.address, id: \.self) { key in
      let label = key == "lines.0" ? "line1" : key == "lines.1" ? "line2" : key
      field(owner + ".address." + key, label)
    }
  }

  @ViewBuilder private var document: some View {
    NessieSection(draftCopy("document")) {
      let label = draftCopy("fields.currency")
      NessieFormField(label, error: error("currency")) {
        NessieSelect(cashCopy("choose"), selection: binding("currency"),
                     options: [NessieOption("", cashCopy("none"))] + financeCurrencies.map { NessieOption($0, $0) })
      }.disabled(!editable)
      ForEach(["issueDate", "dueDate"], id: \.self) { key in
        FinanceDayInput(label: draftCopy("fields." + key), value: binding(key), required: false).disabled(!editable)
      }
      field("terms", "terms")
    }
    NessieSection(draftCopy("issuer")) { commercial("issuerIntent") }
  }

  @ViewBuilder private var lines: some View {
    let items = raw["lines"].items
    NessieSection(draftCopy("lines")) {
      NessieNotice(draftCopy(buffer.content["currency"].isEmpty ? "currencyMissing" : "moneyHint"))
    }
    ForEach(items.indices, id: \.self) { index in
      let path = "lines.\(index)."
      NessieSection(draftCopy("line", ["number": String(index + 1)])) {
        ForEach(DraftContent.lineFields, id: \.self) { key in field(path + key, key) }
        tax(index, path: path + "tax")
        if editable {
          NessieButton(draftCopy("removeLine"), destructive: true) { buffer.content.remove("lines", at: index) }
        }
      }
    }
    if editable && items.count < 1000 {
      NessieButton(draftCopy("addLine"), fullWidth: true) { buffer.content.addLine() }.nessiePageMargin()
    }
  }

  @ViewBuilder private func tax(_ index: Int, path: String) -> some View {
    let value = raw.atField(path)["value"]
    let mode = value["mode"].text
    let rows = value["components"].items
    let choices = ["none", "exclusive", "inclusive"]
    NessieFormField(draftCopy("fields.tax"), isRequired: true, error: error(path)) {
      NessieSelect(draftCopy("tax.choose"), selection: Binding(get: { mode }, set: { next in
        let rates = next != "none" && rows.isEmpty ? [DraftContent.rate()] : rows
        buffer.content.changeTax(index, mode: next, rates: rates)
      }), options: choices.map { NessieOption($0, draftCopy("tax." + $0)) })
    }.disabled(!editable)
    ForEach(rows.indices, id: \.self) { item in
      let label = draftCopy("fields.rate", ["number": String(item + 1)])
      NessieFormField(label, isRequired: true, error: error(path + "." + String(item))) {
        NessieTextField(label, text: Binding(get: { rows[item]["ratePercent"].text }, set: { text in
          var changed = buffer.content.raw.atField(path)["value"]["components"].items
          guard changed.indices.contains(item) else { return }
          changed[item] = changed[item].settingField("ratePercent", .string(text))
          buffer.content.changeTax(index, mode: mode, rates: changed)
        })).disabled(!editable)
      }
      if editable {
        NessieButton(draftCopy("removeTax")) {
          var changed = rows
          changed.remove(at: item)
          buffer.content.changeTax(index, mode: mode, rates: changed)
        }
      }
    }
    if editable && choices.dropFirst().contains(mode) && rows.count < (mode == "inclusive" ? 1 : 10) {
      NessieButton(draftCopy("addTax")) {
        buffer.content.changeTax(index, mode: mode, rates: rows + [DraftContent.rate()])
      }
    }
  }
}
