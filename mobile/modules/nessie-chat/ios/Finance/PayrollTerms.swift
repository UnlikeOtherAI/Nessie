import NessieUI
import SwiftUI

struct PayrollTerms: View {
  let scope: PayrollScope
  let person: ChatValue
  private var path: String { peopleRoot + "/" + person.id }
  private var canSeeRuns: Bool { scope.book.access["runsVisible"].yes && scope.home["runsVisible"].yes }
  private var terms: [ChatValue] { person["terms"].items }

  var body: some View {
    let params = scope.session.route.params
    if scope.book.allows("terms") {
      if let mode = params["change"] {
        PayrollTermsEditor(scope: scope, person: person, correction: mode == "terms" && !terms.isEmpty,
                           canSeeRuns: canSeeRuns)
      } else {
        NessieSection {
          scope.link("changeTerms", path + "?change=dated")
          if !terms.isEmpty { scope.link("termsFix", path + "?change=terms") }
        }
      }
    }
    if let id = params["reviewTerm"]?.lowercased(), let row = terms.first(where: { $0.id == id }) {
      let corrected = row["replacesTermId"] != .null
      NessieSection(payrollCopy(corrected ? "termsFixed" : "termsSaved")) {
        scope.link("dismissTermsReview", path)
      }
      if corrected && canSeeRuns {
        PayrollImpact(scope: scope, person: person.id, term: row, date: "") { _ in EmptyView() }
      }
    }
    NessieSection(payrollCopy("termsHistory")) {
      if terms.isEmpty { NessieNotice(payrollCopy("needsTerms")) }
    }
    ForEach(terms, id: \.id) { row in
      payrollTermSummary(row)
      NessieSection {
        let corrected = row["replacesTermId"] != .null
        let state = row["superseded"].yes ? "termsReplaced" : corrected ? "termsCorrected" : "termsInEffect"
        NessieValueRow(payrollCopy("termsRecord"), value: payrollCopy(state))
        if !row["reason"].text.isEmpty { NessieValueRow(payrollCopy("termsReason"), value: row["reason"].text) }
        if corrected && canSeeRuns { scope.link("termsReviewRuns", path + "?reviewTerm=" + row.id) }
      }
    }
  }
}

private struct PayrollTermsEditor: View {
  @Environment(\.financeLeave) private var leave
  let scope: PayrollScope
  let person: ChatValue
  let correction: Bool
  let canSeeRuns: Bool
  @State private var selected: String?
  @State private var effective: String?
  private var path: String { peopleRoot + "/" + person.id }
  private var active: [ChatValue] {
    person["terms"].items.filter { !$0["superseded"].yes }.sorted { $0["effectiveOn"].text > $1["effectiveOn"].text }
  }
  private var termID: String { selected ?? active.first?.id ?? "" }
  private var date: String { effective ?? (correction ? active.first?["effectiveOn"].text ?? "" : "") }
  private var basis: ChatValue {
    active.first { correction ? $0.id == termID : $0["effectiveOn"].text <= date } ?? .null
  }

  private var outside: Bool {
    let original = basis["effectiveOn"].text
    return active.contains {
      let day = $0["effectiveOn"].text
      return (day < original && date <= day) || (day > original && date >= day)
    }
  }

  var body: some View {
    NessieSection(payrollCopy("whatHappened")) {
      if !active.isEmpty {
        paySelect("termsChangeType", Binding(get: { correction ? "terms" : "dated" }, set: {
          let next = path + "?change=" + $0
          if let leave { leave.go { scope.open(next) } } else { scope.open(next) }
        }), [NessieOption("dated", payrollCopy("termsDated")), NessieOption("terms", payrollCopy("termsFix"))])
      }
      if correction {
        let options = active.map {
          NessieOption($0.id, financeDate($0["effectiveOn"].text) + " · " + $0["jobTitle"].text)
        }
        paySelect("termToFix", Binding(get: { termID }, set: { id in
          selected = id
          effective = active.first { $0.id == id }?["effectiveOn"].text
        }), options)
      }
      let day = Binding(get: { date }, set: { effective = $0 })
      FinanceDayInput(label: payrollCopy("from"), value: day, required: true)
    }
    if !date.isEmpty {
      if correction && (basis == .null || outside) {
        NessieNotice(payrollCopy("termsBoundary")).nessiePageMargin()
      } else if !correction && basis["effectiveOn"].text == date {
        NessieNotice(payrollCopy("termsDateInUse")).nessiePageMargin()
      } else if canSeeRuns {
        PayrollImpact(scope: scope, person: person.id, term: correction ? basis : .null, date: date) { valid in
          form(valid)
        }.id(date + basis.id)
      } else { form(scope.current) }
    }
    NessieSection { scope.link("cancel", path) }
  }

  private func form(_ valid: @escaping () -> Bool) -> some View {
    let employer = scope.book.employers.first { $0.id == person["employerId"].text } ?? .null
    return PayrollTermFields(scope: scope, person: person.id, basis: basis, employer: employer,
                             correction: correction, date: date, valid: valid).id(basis.id)
  }
}

private struct PayrollTermFields: View {
  let scope: PayrollScope
  let person: String
  let basis: ChatValue
  let employer: ChatValue
  let correction: Bool
  let date: String
  let valid: () -> Bool
  @State private var values = [String: String]()

  private func value(_ key: String) -> String {
    if key == "country" && !correction && employer != .null { return employer["country"].text }
    return values[key] ?? basis[key].text
  }

  private func field(_ key: String) -> Binding<String> {
    Binding(get: { value(key) }, set: { values[key] = $0 })
  }

  private var departments: [NessieOption<String>] {
    var rows = [NessieOption("", payrollCopy("unassigned"))]
    let list = employer["departments"].items
    let saved = basis["departmentId"].text
    if !saved.isEmpty && !list.contains(where: { $0.id == saved }) {
      rows.append(NessieOption(saved, basis["departmentName"].text))
    }
    return rows + list.map { NessieOption($0.id, $0["name"].text) }
  }

  private var command: [String: Any]? {
    let country = value("country").uppercased()
    let currency = value("currency")
    guard country.range(of: "^[A-Z]{2}$", options: .regularExpression) != nil,
      let scale = financeScales[currency], let amount = financeDecimal(value("basePay"), scale: scale),
      ["monthly", "weekly"].contains(value("frequency")), validSetupText(value("jobTitle"), limit: 150),
      validSetupText(values["reason"] ?? "", limit: 250) else { return nil }
    var output: [String: Any] = [
      "action": "terms", "employeeId": person, "effectiveOn": date, "currency": currency,
      "country": country, "frequency": value("frequency"), "basePay": amount,
      "jobTitle": value("jobTitle").trimmingCharacters(in: .whitespaces),
      "reason": value("reason").trimmingCharacters(in: .whitespaces)
    ]
    let department = value("departmentId")
    if employer != .null { output["departmentId"] = department.isEmpty ? NSNull() : department as Any }
    if correction { output["replacesTermId"] = basis.id }
    return output
  }

  var body: some View {
    NessieSection {
      payField("jobTitle", field("jobTitle"))
      payField("countryCode", field("country")).disabled(correction || employer != .null)
      if employer != .null { paySelect("department", field("departmentId"), departments, required: false) }
      let choose = NessieOption("", payrollCopy("choose"))
      let currencies = financeCurrencies.map { NessieOption($0, $0) }
      paySelect("currency", field("currency"), [choose] + currencies).disabled(correction)
      let periods = ["weekly", "monthly"].map { NessieOption($0, payrollCopy($0)) }
      paySelect("frequency", field("frequency"), [choose] + periods)
      payField("basePay", field("basePay"))
      payField("termsReason", Binding(get: { values["reason"] ?? "" }, set: { values["reason"] = $0 }))
      NessieButton(payrollCopy(correction ? "termsSaveRecord" : "saveTerms"), variant: .primary) {
        guard let command, valid() else { return }
        scope.save(command, checking: valid) { scope.open(peopleRoot + "/" + person + "?reviewTerm=" + $0) }
      }.disabled(command == nil)
    }.financeUnsaved(values.contains { $0.value != basis[$0.key].text })
  }
}
