import NessieUI
import SwiftUI

struct PayrollCalculation: View {
  let scope: PayrollScope
  let person: String
  @State private var preview: ChatValue = .null
  @State private var version = 0
  @State private var key = ""
  @State private var busy = false
  @State private var errorKey = ""
  private let totals = ["gross", "incomeTax", "employeeContributions", "employerContributions", "net", "employerCost"]
  private var path: String { "/api/v1/finance/payroll/runs/" + scope.run.id + "/people/" + person + "/calculation/" }
  private var country: String {
    let worker = scope.book.people.first { $0.id == person }
    return worker?["terms"].items.first {
      !$0["superseded"].yes && $0["effectiveOn"].text <= scope.run["endOn"].text
    }?["country"].text ?? ""
  }

  var body: some View {
    NessieSection(payrollCopy("calculate")) {
      NessieButton(payrollCopy("preview")) { perform(apply: false) }
      if !errorKey.isEmpty { NessieNotice(payrollCopy(errorKey)) }
      if preview != .null && version != scope.runVersion {
        NessieNotice(payrollCopy("changed"))
      } else if preview["status"].text == "unsupported" {
        let reason = preview["reason"].text
        let code = payrollRefusals[reason] ?? reason
        let name = "payrollPolicy.refusals." + code
        let label = financeCopy(name)
        NessieNotice(label == name ? financeCopy("payrollPolicy.refusals.unsupported_profile") : label)
        let missing = preview["missingFields"].items
        ForEach(missing, id: \.self) { field in
          let key = "payrollPolicy.fields." + country + "." + field.text + ".label"
          if financeCopy(key) != key { NessieNotice(financeCopy(key)) }
        }
        NessieNotice(payrollCopy(missing.isEmpty ? "manualCountry" : "missingFacts"))
      } else if preview["status"].text == "calculated" {
        NessieNotice(payrollCopy("rules", ["version": preview["policyVersion"].text]))
        ForEach(totals, id: \.self) { field in
          NessieValueRow(payrollCopy(field), value: scope.money(preview[field].text))
        }
        NessieButton(payrollCopy("apply"), variant: .primary) { perform(apply: true) }
      }
    }.disabled(busy)
  }

  private func perform(apply: Bool) {
    guard !busy, scope.current(), scope.book.allows("entry"), scope.draft else { return }
    busy = true
    errorKey = ""
    Task {
      defer { busy = false }
      do {
        if apply {
          guard version == scope.runVersion, preview["status"].text == "calculated" else { return }
          let command: [String: Any] = [
            "key": key, "expectedVersion": version, "previewToken": preview["previewToken"].text
          ]
          let receipt = try await scope.session.api.get(path + "apply", "POST", command)
          guard receipt["key"].text == key, UUID(uuidString: receipt.id) != nil else {
            throw URLError(.badServerResponse)
          }
          if scope.current() { scope.refresh() }
        } else {
          preview = .null
          let data = try await scope.session.api.get(path + "preview", "POST", ["expectedVersion": scope.runVersion])
          guard valid(data), scope.current() else { throw URLError(.badServerResponse) }
          version = scope.runVersion
          key = UUID().uuidString.lowercased()
          preview = data
        }
      } catch { errorKey = payrollFailure(error) }
    }
  }

  private func valid(_ data: ChatValue) -> Bool {
    if data["status"].text == "unsupported" { return !data["reason"].text.isEmpty }
    return data["status"].text == "calculated" && data["currency"] == scope.run["currency"]
      && !data["policyVersion"].text.isEmpty
      && data["previewToken"].text.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil
      && totals.allSatisfy { PayrollAmount.number(data[$0].text) != nil }
  }
}
