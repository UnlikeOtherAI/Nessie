import NessieUI
import SwiftUI

private struct PayrollLine: Identifiable {
  let id = UUID()
  var kind = "earning"
  var label = ""
  var amount = ""
}

struct PayrollEntryForm: View {
  let scope: PayrollScope
  let person: String
  let close: () -> Void
  @State private var lines: [PayrollLine]
  @State private var source: String
  @State private var version: Int
  @State private var review: ChatValue
  @State private var confirmed = false
  @State private var start: [String]?
  private var typed: [String] { [source] + lines.flatMap { [$0.kind, $0.label, $0.amount] } }
  private let kinds = ["earning", "deduction", "employerLiability"]

  init(scope: PayrollScope, person: String, entry: ChatValue, reviewed: ChatValue, close: @escaping () -> Void) {
    self.scope = scope
    self.person = person
    self.close = close
    let rows = entry["lines"].items.map {
      PayrollLine(kind: $0["kind"].text, label: $0["label"].text, amount: $0["amount"].text)
    }
    _lines = State(initialValue: rows.isEmpty ? [PayrollLine()] : rows)
    _version = State(initialValue: scope.runVersion)
    _review = State(initialValue: reviewed)
    _source = State(initialValue: entry["source"]["kind"].text == "staff_entered" ? entry["sourceReference"].text : "")
  }

  private var command: [String: Any]? {
    guard scope.runVersion == version, review == .null || confirmed, (1...128).contains(lines.count),
      validSetupText(source, limit: 250), let scale = financeScales[scope.run["currency"].text] else { return nil }
    var rows = [[String: String]]()
    for line in lines {
      guard kinds.contains(line.kind), validSetupText(line.label),
        let amount = financeDecimal(line.amount, scale: scale, signed: true) else { return nil }
      rows.append(["kind": line.kind, "label": line.label.trimmingCharacters(in: .whitespaces), "amount": amount])
    }
    var input = scope.target("entry")
    input["employeeId"] = person
    input["sourceReference"] = source.trimmingCharacters(in: .whitespaces)
    input["lines"] = rows
    if review != .null { input["reviewedPay"] = review.documentJSON }
    return input
  }

  var body: some View {
    NessieNotice(payrollCopy(scope.correction ? "adjustmentHelp" : "manualHelp")).nessiePageMargin()
    ForEach($lines) { $line in
      NessieSection {
        paySelect("kind", $line.kind, kinds.map { NessieOption($0, payrollCopy($0)) })
        payField("item", $line.label)
        let label = payrollCopy("amount") + " (" + scope.run["currency"].text + ")"
        NessieFormField(label, isRequired: true) { NessieTextField(label, text: $line.amount) }
        if lines.count > 1 {
          NessieButton(payrollCopy("remove")) { lines.removeAll { $0.id == line.id } }
        }
      }
    }
    NessieSection {
      NessieButton(payrollCopy("addLine")) { lines.append(PayrollLine()) }.disabled(lines.count >= 128)
      regularItems
      if review != .null { NessieSwitchRow(payrollCopy("confirmRemaining"), isOn: $confirmed) }
      payField("source", $source)
      if scope.runVersion != version { NessieNotice(payrollCopy("changed")) }
      NessieButton(payrollCopy("saveAmounts"), variant: .primary) {
        if let command { scope.save(command) { _ in close() } }
      }.disabled(command == nil)
      NessieButton(payrollCopy("cancel"), action: close)
    }.financeUnsaved(confirmed || start.map { $0 != typed } ?? false)
    .onAppear { if start == nil { start = typed } }
  }

  @ViewBuilder private var regularItems: some View {
    let items = scope.run["regularItems"].items
    if !items.isEmpty {
      let options = items.indices.map { index in
        NessieOption(String(index), items[index]["name"].text + " · " + payrollCopy(items[index]["kind"].text))
      }
      paySelect("regularItem", Binding(get: { "" }, set: { key in
        guard let index = Int(key), items.indices.contains(index), lines.count < 128 else { return }
        let item = items[index]
        let line = PayrollLine(kind: item["kind"].text, label: item["name"].text)
        if lines.count == 1 && lines[0].label.isEmpty && lines[0].amount.isEmpty {
          lines = [line]
        } else { lines.append(line) }
      }), [NessieOption("", payrollCopy("choose"))] + options, required: false).disabled(lines.count >= 128)
    }
  }
}
