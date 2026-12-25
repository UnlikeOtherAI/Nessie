import NessieUI
import SwiftUI

private struct RegularPayrollItem: Identifiable {
  let id = UUID()
  var name = ""
  var kind = "earning"
  var fields: [String: String] { ["name": name, "kind": kind] }
}

struct PayrollPreferences: View {
  let scope: PayrollSetupScope
  @State private var difference: String
  @State private var from: String
  @State private var items: [RegularPayrollItem]
  private var original: ChatValue { scope.data["settings"] }
  private var countries: [String] { Set(scope.employers.map { $0["country"].text }).sorted() }

  init(scope: PayrollSetupScope) {
    self.scope = scope
    let settings = scope.data["settings"]
    _difference = State(initialValue: String(settings["differencePercent"].count))
    _from = State(initialValue: scope.today)
    _items = State(initialValue: settings["regularItems"].items.map {
      RegularPayrollItem(name: $0["name"].text, kind: $0["kind"].text)
    })
  }

  private var typed: Bool {
    let saved = original["regularItems"].items.map { ["name": $0["name"].text, "kind": $0["kind"].text] }
    return difference != String(original["differencePercent"].count) || from != scope.today
      || items.map(\.fields) != saved
  }

  private var valid: Bool {
    guard let percent = Int(difference), (0...100).contains(percent), LedgerAddress.day(from) else { return false }
    return items.count <= 100 && items.allSatisfy { validSetupText($0.name) }
  }

  var body: some View {
    Group {
      NessieSection(setupCopy("approval")) {
        NessieSwitchRow(setupCopy("secondApprover"), isOn: Binding(
          get: { original["secondApprover"].yes }, set: { checked in
            let settings = original.settingField("secondApprover", .flag(checked))
            save(settings.documentJSON, effectiveOn: scope.today)
          }
        ))
        setupField("difference", $difference)
      }
      NessieSection(setupCopy("regularItems")) {
        ForEach($items) { $item in
          setupField("name", $item.name)
          setupChoice("itemType", $item.kind, ["earning", "deduction", "employerLiability"])
          if scope.editable {
            NessieButton(setupCopy("remove")) {
              let id = item.id
              items.removeAll { $0.id == id }
            }
          }
        }
        if scope.editable {
          NessieButton(setupCopy("addItem")) { items.append(RegularPayrollItem()) }.disabled(items.count >= 100)
          FinanceDayInput(label: setupCopy("from"), value: $from, required: true)
          NessieButton(setupCopy("save"), variant: .primary) {
            guard valid, let percent = Int(difference) else { return }
            let settings: [String: Any] = [
              "secondApprover": original["secondApprover"].yes,
              "differencePercent": percent, "regularItems": items.map(\.fields)
            ]
            save(settings, effectiveOn: from)
          }.disabled(!valid)
        }
      }
    }.disabled(!scope.editable)
      .financeUnsaved(scope.editable && typed)
    NessieSection(setupCopy("retention")) {
      ForEach(countries, id: \.self) { country in
        let name = chatLocale().localizedString(forRegionCode: country) ?? country
        NessieValueRow(name, value: setupCopy("askAccountant"))
      }
    }
  }

  private func save(_ settings: Any, effectiveOn: String) {
    guard scope.editable else { return }
    scope.save(["action": "settings", "expectedRevision": scope.data["revision"].count,
                "settings": settings, "effectiveOn": effectiveOn])
  }
}
