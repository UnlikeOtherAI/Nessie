import NessieUI
import SwiftUI

func validSetupText(_ text: String, limit: Int = 160, required: Bool = true) -> Bool {
  let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
  return (!required || !trimmed.isEmpty) && trimmed.utf16.count <= limit &&
    trimmed.rangeOfCharacter(from: .controlCharacters) == nil
}

func setupField(_ key: String, _ value: Binding<String>, required: Bool = true) -> some View {
  let label = setupCopy(key)
  return NessieFormField(label, isRequired: required) { NessieTextField(label, text: value) }
}

func setupChoice(_ key: String, _ value: Binding<String>, _ values: [String]) -> some View {
  let label = setupCopy(key)
  return NessieFormField(label) {
    NessieSelect(label, selection: value, options: values.map { NessieOption($0, setupCopy($0)) })
  }
}

struct EmployerForm: View {
  let scope: PayrollSetupScope
  let employer: ChatValue
  @State private var step: Int
  @State private var country: String
  @State private var name: String
  @State private var registration: String
  @State private var provider: String
  @State private var frequency: String
  @State private var payDay: String
  @State private var month: String
  @State private var weekend: String
  @State private var format: String
  @State private var from: String
  private var typed: [String] {
    [country, name, registration, provider, frequency, payDay, month, weekend, format, from]
  }
  @State private var start: [String]?

  init(scope: PayrollSetupScope, employer: ChatValue) {
    self.scope = scope
    self.employer = employer
    let version = effectiveEmployer(employer, today: scope.today)
    let details = version["details"]
    _step = State(initialValue: employer == .null ? 0 : 3)
    _country = State(initialValue: employer["country"].text)
    _name = State(initialValue: details["legalName"].text)
    _registration = State(initialValue: details["registration"].text)
    _provider = State(initialValue: details["provider"].text)
    _frequency = State(initialValue: employer == .null ? "monthly" : details["frequency"].text)
    _payDay = State(initialValue: employer == .null ? "28" : String(details["payDay"].count))
    _month = State(initialValue: details["monthOffset"].count == 1 ? "nextMonth" : "sameMonth")
    _weekend = State(initialValue: employer == .null ? "previous" : details["weekend"].text)
    _format = State(initialValue: details["bankFormat"].text)
    _from = State(initialValue: max(scope.today, version["effectiveOn"].text))
  }

  private var weekly: Bool { frequency == "weekly" }
  private var valid: Bool {
    if step == 0 { return !country.isEmpty }
    guard validSetupText(name), validSetupText(registration, limit: 240, required: false),
      validSetupText(provider, required: false) else { return false }
    if step == 1 { return true }
    guard let day = Int(payDay), (1...(weekly ? 7 : 31)).contains(day) else { return false }
    return LedgerAddress.day(from) && validSetupText(format, limit: 100, required: false)
  }

  var body: some View {
    let original = effectiveEmployer(employer, today: scope.today)["details"]
    NessieSection(employer == .null ? setupCopy("addEmployer") : original["legalName"].text) {
      Group {
        if step == 0 || step == 3 { region }
        if step == 1 || step == 3 {
          setupField("legalName", $name)
          setupField("registration", $registration, required: false)
          setupField("provider", $provider, required: false)
        }
        if step >= 2 { cycle }
      }.disabled(!scope.editable)
      NessieButton(setupCopy("back")) {
        if step > 0 && employer == .null { step -= 1 } else { scope.select("") }
      }
      if scope.editable {
        NessieButton(setupCopy(step < 2 ? "continue" : "save"), variant: .primary, action: next).disabled(!valid)
      }
    }
    .financeUnsaved(scope.editable && start.map { $0 != typed } ?? false)
    .onAppear { if start == nil { start = typed } }
  }

  @ViewBuilder private var region: some View {
    let label = setupCopy("country")
    if employer == .null {
      NessieFormField(label, isRequired: true) {
        NessieSelect(label, selection: $country, options: [NessieOption("", cashCopy("choose"))] + businessCountries())
      }
      if !country.isEmpty { NessieNotice(setupCopy("providerAmounts")) }
    } else {
      NessieValueRow(label, value: chatLocale().localizedString(forRegionCode: country) ?? country)
      NessieNotice(setupCopy("fixedCountry"))
    }
  }

  @ViewBuilder private var cycle: some View {
    setupChoice("frequency", Binding(get: { frequency }, set: { value in
      if frequency != value { frequency = value; month = "sameMonth"; payDay = "1" }
    }), ["monthly", "weekly"])
    setupField(weekly ? "weekDay" : "payDay", $payDay)
    if !weekly { setupChoice("payMonth", $month, ["sameMonth", "nextMonth"]) }
    setupChoice("weekend", $weekend, ["previous", "next", "unchanged"])
    setupField("bankFormat", $format, required: false)
    FinanceDayInput(label: setupCopy("from"), value: $from, required: true)
  }

  private func next() {
    guard scope.editable, valid else { return }
    if step < 2 { step += 1; return }
    guard let day = Int(payDay) else { return }
    let details: [String: Any] = [
      "legalName": name, "registration": registration, "provider": provider, "bankFormat": format,
      "frequency": frequency, "payDay": day, "monthOffset": month == "nextMonth" ? 1 : 0, "weekend": weekend
    ]
    if employer == .null {
      scope.save(["action": "employer", "country": country, "details": details, "effectiveOn": from])
    } else {
      scope.save(["action": "details", "employerId": employer.id, "expectedRevision": employer["revision"].count,
                  "details": details, "effectiveOn": from])
    }
  }
}

struct PayrollDepartments: View {
  let scope: PayrollSetupScope
  let employer: ChatValue
  @State private var remove = ""
  @State private var replacement = ""
  @State private var name = ""
  @State private var code = ""
  private var rows: [ChatValue] { employer["departments"].items }

  var body: some View {
    NessieSection(setupCopy("departments")) {
      ForEach(rows, id: \.id) { row in
        let people = setupCopy("people") + " · " + String(row["people"].count)
        NessieValueRow(row.label + " · " + row["costCode"].text, value: people)
        if scope.editable {
          NessieButton(setupCopy("remove")) { remove = row.id; replacement = "" }
        }
      }
    }
    if scope.editable {
      if let current = rows.first(where: { $0.id == remove }) {
        archive(current)
      } else {
        NessieSection(setupCopy("addDepartment")) {
          setupField("name", $name)
          setupField("costCode", $code)
          NessieButton(setupCopy("addDepartment"), variant: .primary) {
            scope.save(["action": "department", "employerId": employer.id, "name": name, "costCode": code])
          }.disabled(!validSetupText(name) || !validSetupText(code, limit: 64))
        }.financeUnsaved(!name.isEmpty || !code.isEmpty)
      }
    }
  }

  private func archive(_ row: ChatValue) -> some View {
    let people = row["people"].count
    let needsMove = people > 0
    let others = rows.filter { $0.id != row.id }
    let valid = others.contains { $0.id == replacement }
    let label = setupCopy("moveTo")
    return NessieSection(row.label) {
      if needsMove {
        NessieFormField(label, isRequired: true) {
          NessieSelect(label, selection: $replacement, options: [NessieOption("", cashCopy("choose"))] +
            others.map { NessieOption($0.id, $0.label) })
        }
      }
      NessieButton(setupCopy("remove")) {
        let target: Any = (needsMove ? replacement : nil) as Any? ?? NSNull()
        scope.save(["action": "archiveDepartment", "departmentId": row.id, "replacementId": target])
      }.disabled(needsMove && !valid)
      NessieButton(financeCopy("cancel")) { remove = "" }
    }.financeUnsaved(!replacement.isEmpty)
  }
}
