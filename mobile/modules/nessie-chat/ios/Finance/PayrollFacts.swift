import NessieUI
import SwiftUI

private func factText(_ value: ChatValue) -> String {
  switch value {
  case .number(let number): return NSDecimalNumber(decimal: Decimal(number)).stringValue
  case .flag(let flag): return String(flag)
  default: return value.text
  }
}

struct PayrollFacts: View {
  let scope: PayrollScope
  let person: ChatValue
  @State private var date = DateFormatter.financeDay.string(from: Date())
  private var path: String { "/api/v1/finance/payroll/people/" + person.id + "/country-facts" }

  var body: some View {
    NessieSection(payrollCopy("tax")) {
      FinanceDayInput(label: payrollCopy("from"), value: $date, required: true)
    }
    if person["terms"].items.contains(where: { !$0["superseded"].yes && $0["effectiveOn"].text <= date }) {
      FinanceRead(session: scope.session, failureKey: failure, load: load) { facts, current, reload in
        if facts["policyVersion"] == .null {
          NessieNotice(payrollCopy("manualCountry")).nessiePageMargin()
        } else {
          PayrollFactEditor(scope: scope, path: path, facts: facts, valid: current, refresh: reload)
        }
      }.id(date)
    } else { NessieNotice(payrollCopy("needsTerms")).nessiePageMargin() }
  }

  private func failure(_ error: Error) -> String { "financePayroll.unavailable" }

  private func load() async throws -> ChatValue {
    let value = try await scope.session.api.get(financePath(path, ["asOf": date]))
    guard value["asOf"].text == date, value["country"].text.count == 2, value["revision"].text.count == 64,
      case .array(let fields) = value["fields"], Set(fields.map { $0["key"] }).count == fields.count,
      fields.allSatisfy({ !$0["key"].text.isEmpty }), case .object = value["values"]
    else { throw URLError(.cannotParseResponse) }
    return value
  }
}

private struct PayrollFactEditor: View {
  let scope: PayrollScope
  let path: String
  let facts: ChatValue
  let valid: () -> Bool
  let refresh: () -> Void
  @State private var snapshot: ChatValue?
  @State private var changes = [String: ChatValue]()
  @State private var source = ""
  @State private var busy = false
  @State private var message = ""
  private var initial: ChatValue { snapshot ?? facts }
  private var stale: Bool {
    initial["revision"] != facts["revision"] || initial["policyVersion"] != facts["policyVersion"]
      || initial["country"] != facts["country"]
  }

  private func fieldValue(_ key: String) -> ChatValue { changes[key] ?? initial["values"][key] }

  private var visible: [ChatValue] {
    initial["fields"].items.filter {
      let rule = $0["when"]
      return rule == .null || fieldValue(rule["key"].text) == rule["equals"]
    }
  }

  private var values: [String: ChatValue]? {
    var data = [String: ChatValue]()
    for field in visible {
      let key = field["key"].text
      guard let value = changes[key] else { continue }
      if field["kind"].text == "number", case .string(let raw) = value {
        guard let number = Double(raw), number.isFinite else { return nil }
        data[key] = .number(number)
      } else {
        guard value.text.utf16.count <= 500 else { return nil }
        data[key] = value
      }
    }
    return data
  }

  var body: some View {
    let edit = scope.book.allows("terms")
    NessieSection(payrollCopy("rules", ["version": initial["policyVersion"].text])) {
      ForEach(visible, id: \.self) { field in
        control(field).disabled(!edit || stale || busy)
      }
      if edit {
        payField("source", $source).disabled(stale || busy)
        NessieButton(payrollCopy("saveDetails"), variant: .primary) { save() }
          .disabled(stale || busy || values?.isEmpty != false || !validSetupText(source, limit: 250))
      }
      if stale || !message.isEmpty { NessieNotice(payrollCopy(stale ? "changed" : message)) }
      if stale { NessieButton(payrollCopy("retry")) { refresh() } }
    }.financeUnsaved(!changes.isEmpty || !source.isEmpty)
    .onAppear { if snapshot == nil { snapshot = facts } }
  }

  @ViewBuilder private func control(_ field: ChatValue) -> some View {
    let name = field["key"].text
    let key = "payrollPolicy.fields." + initial["country"].text + "." + name
    let label = financeCopy(key + ".label")
    let raw = fieldValue(name)
    let required = field["required"].yes
    let options = field["kind"].text == "boolean" && field["options"] == .null
      ? [ChatValue.flag(true), .flag(false)] : field["options"].items
    if !options.isEmpty {
      choices(options, key: key, field: field, value: raw)
    } else {
      let text = Binding(get: { factText(fieldValue(name)) }, set: { value in
        changes[name] = value.isEmpty ? .null : .string(value)
      })
      if field["kind"].text == "date" {
        FinanceDayInput(label: label, value: text, required: false)
      } else { NessieFormField(label, isRequired: required) { NessieTextField(label, text: text) } }
    }
    NessieNotice(financeCopy(key + ".help"))
    if required && raw == .null { NessieNotice(payrollCopy("needsDetails")) }
    let evidence = initial["evidence"][name]
    if evidence != .null {
      let info = evidence["source"].text + " · " + financeDate(evidence["effectiveFrom"].text)
      NessieValueRow(payrollCopy("source"), value: info)
    }
  }

  private func choices(_ list: [ChatValue], key: String, field: ChatValue, value: ChatValue) -> some View {
    let name = field["key"].text
    let label = financeCopy(key + ".label")
    let options = list.indices.map { index in
      let suffix = factText(list[index]).replacingOccurrences(of: ".", with: "_")
      return NessieOption(index, financeCopy(key + ".choices.v" + suffix))
    }
    return NessieFormField(label, isRequired: field["required"].yes) {
      NessieSelect(label, selection: Binding(get: { list.firstIndex(of: value) ?? -1 }, set: {
        changes[name] = list.indices.contains($0) ? list[$0] : .null
      }), options: [NessieOption(-1, payrollCopy("unknown"))] + options)
    }
  }

  private func save() {
    guard !busy, !stale, valid(), scope.current(), let values, !values.isEmpty,
      scope.book.allows("terms") else { return }
    let body: [String: Any] = [
      "effectiveFrom": initial["asOf"].text, "country": initial["country"].text, "source": source,
      "policyVersion": initial["policyVersion"].text, "expectedRevision": initial["revision"].text,
      "values": values.mapValues(\.documentJSON)
    ]
    busy = true
    Task {
      defer { busy = false }
      do {
        _ = try await scope.session.api.get(path, "POST", body)
        if valid() && scope.current() { refresh() }
      } catch { message = payrollFailure(error) }
    }
  }
}
