import NessieUI
import SwiftUI

struct CashEditorMode {
  var action = ""
  var template: Bool { ["createTemplate", "editTemplate"].contains(action) }
  var schedule: Bool { ["schedule", "editSchedule", "postScheduled"].contains(action) }
  var date: Bool { !template && action != "postScheduled" }
  var receipt: Bool { !template && !schedule }
  var category: Bool { template || action == "use" }
  var canPick: Bool { action != "editSchedule" && action != "postScheduled" }
}

struct CashEditorFields: View {
  let session: FinanceSession
  @Binding var draft: CashEntry
  var mode = CashEditorMode()
  let allowed: () -> Bool
  let changed: () -> Void

  private var category: some View {
    FinanceRead(session: session, load: { try await session.scoped("cash/labels") }, content: { data, valid, _ in
      let labels = data["labels"].items.filter { $0["group"].text == "category" && !$0["archived"].yes }
      let options = labels.map { NessieOption($0.id, $0["name"].text) }
      NessieFormField(cashCopy("category")) {
        NessieSelect(cashCopy("choose"), selection: value("category"),
                     options: [NessieOption("", cashCopy("none"))] + options).disabled(!valid())
      }
    })
  }

  private func value(_ key: String) -> Binding<String> {
    Binding(get: { draft.values[key] ?? "" }, set: {
      if allowed() { draft.values[key] = $0; changed() }
    })
  }

  private func text(_ key: String, required: Bool = true, currency: String = "") -> some View {
    let label = cashCopy(key) + (currency.isEmpty ? "" : " (" + currency + ")")
    return NessieFormField(label, isRequired: required) { NessieTextField(label, text: value(key)) }
  }

  private func choice(_ key: String, area: String, required: Bool = false, exclude: String? = nil) -> some View {
    CashRecordChoice(session: session, field: key, area: area, selected: draft.picks[key],
                     required: required, exclude: exclude) { row in
      if allowed() { draft.pick(key, row); changed() }
    }
  }

  var body: some View {
    switch draft.action {
    case "account":
      text("name")
      NessieFormField(cashCopy("currency"), isRequired: true) {
        NessieSelect(cashCopy("choose"), selection: value("currency"),
                     options: FinanceReceiptDraft.currencies.map { NessieOption($0, $0) })
      }
      FinanceDayInput(label: cashCopy("date"), value: value("date"), required: true)
      text("opening")
    case "supplier":
      text("name")
      text("reference", required: false)
      NessieNotice(cashCopy("supplierReferenceHelp"))
    case "renameAccount": text("name")
    case "archiveAccount": NessieNotice(cashCopy("archiveHint"))
    case "entry", "transfer":
      if mode.canPick && draft.fixed == .null { choice("account", area: "accounts", required: true) }
      if mode.canPick, draft.action == "transfer", draft.account != .null {
        choice("destination", area: "accounts", required: true, exclude: draft.account.id)
      }
      if mode.date { FinanceDayInput(label: cashCopy("date"), value: value("date"), required: true) }
      text("description")
      text("amount", required: !mode.template, currency: draft.source)
      if draft.action == "entry" {
        NessieNotice(cashCopy("signedHint"))
        if !mode.schedule { choice("supplier", area: "suppliers") }
        if mode.receipt { choice("receipt", area: "receipts") }
        if mode.category { category }
      } else if !mode.template {
        if draft.foreign {
          text("receivedAmount", currency: draft.target)
          NessieNotice(cashCopy("receivedAmountHelp"))
        }
        text("feeAmount", required: false, currency: draft.source)
      }
    default: EmptyView()
    }
  }
}
