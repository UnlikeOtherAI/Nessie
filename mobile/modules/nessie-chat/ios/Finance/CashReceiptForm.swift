import NessieUI
import SwiftUI

func receiptAction(_ action: String) -> String {
  switch action {
  case "detachReceipt": return cashCopy("receiptMatch.detach")
  case "setReceiptLines": return cashCopy("receiptLines.edit")
  default: return cashCopy("action." + action)
  }
}

struct CashReceiptForm: View {
  let session: FinanceSession
  let row: ChatValue
  let currency: String
  let current: () -> Bool
  let refresh: () -> Void
  @EnvironmentObject private var files: FinanceFiles
  @State private var draft = FinanceReceiptDraft(row: nil, key: nil)
  @State private var supplier: ChatValue?
  @State private var busy = false
  @State private var loaded = false
  @State private var autoSuggest = false
  @State private var start: FinanceReceiptDraft?
  private var creating: Bool { row == .null }

  var body: some View {
    NessieSection(cashCopy(creating ? "action.receipt" : "action.editReceipt")) {
      if creating {
        ReceiptCapture(session: session, path: "cash/receipts/scan", draft: $draft, busy: $busy, current: current)
          .id(draft.source?.bytes)
      }
      if !creating || draft.source != nil {
        ReceiptFields(draft: $draft, personal: false)
        NessieFormField(cashCopy("receiptNumber")) {
          NessieTextField(cashCopy("receiptNumber"), text: Binding(
            get: { draft["receiptNumber"] }, set: { draft["receiptNumber"] = $0 }))
        }
        CashRecordChoice(session: session, field: "supplier", area: "suppliers", selected: supplier) { supplier = $0 }
        if creating && draft.source?.mime != "application/xml" {
          NessieNotice(cashCopy("receiptCategory.readNotice"))
          NessieSwitchRow(cashCopy("receiptCategory.suggest"), isOn: $autoSuggest)
        }
        let action = creating ? "receipt" : "editReceipt"
        CashSave(session: session, title: receiptAction(action), command: command,
                 current: current, saved: saved)
      }
    }
    .disabled(busy)
    .financeUnsaved(creating ? draft.source != nil || supplier != nil
      : start.map { draft != $0 || (supplier?.id ?? "") != row["supplierId"].text } ?? false)
    .onAppear(perform: begin)
    .onChange(of: files.selection) { _, _ in receive() }
  }

  private func begin() {
    guard !loaded else { return }
    loaded = true
    if creating {
      draft.values["currency"] = currency
      receive()
    } else {
      var saved = FinanceReceiptDraft(row: .object(["facts": row]), key: nil)
      saved.values["receiptNumber"] = row["receiptNumber"].text
      draft = saved
      start = saved
      if row["supplierId"] != .null {
        supplier = .object(["id": row["supplierId"], "title": row["supplier"]])
      }
    }
  }

  private func receive() {
    guard creating, let file = files.selection else { return }
    draft.replace(file)
    if draft["currency"].isEmpty { draft.values["currency"] = currency }
    autoSuggest = false
    files.selection = nil
  }

  private var command: [String: Any]? {
    guard var data = draft.bookFacts, draft["receiptNumber"].utf16.count <= 120 else { return nil }
    data["receiptNumber"] = draft["receiptNumber"]
    if let supplier { data["supplierId"] = supplier.id } else { data["supplierId"] = NSNull() }
    if creating {
      guard let original = draft.source else { return nil }
      data["action"] = "receipt"
      data.merge(original.payload) { $1 }
    } else {
      data.merge(CashReceiptAccess(row: row).command("editReceipt")) { $1 }
    }
    return data
  }

  private func saved(_ id: String) {
    guard creating else { refresh(); return }
    guard autoSuggest, draft.source?.mime != "application/xml" else { session.open(cashReceipts + id); return }
    busy = true
    Task {
      defer { busy = false }
      if current() { try? await session.suggestReceipt(id, retry: false) }
      if session.active { session.open(cashReceipts + id) }
    }
  }
}

struct ReceiptDecision: View {
  let session: FinanceSession
  let access: CashReceiptAccess
  let action: String
  let current: () -> Bool
  let refresh: () -> Void
  @State private var account: ChatValue?
  @State private var date = ""
  @State private var reason = ""

  var body: some View {
    NessieSection(receiptAction(action)) {
      NessieValueRow(access.row["label"].text, value: financeAmount(access.row["money"]))
      if action == "postReceipt" {
        NessieNotice(financeCopy("cash.postReceiptHelp", ["amount": financeAmount(access.row["money"])]))
        CashRecordChoice(session: session, field: "account", area: "accounts", selected: account, required: true,
                         currency: access.row["money"]["currency"].text) { account = $0 }
        FinanceDayInput(label: cashCopy("paidDate"), value: $date, required: true)
      } else {
        if action == "detachReceipt" {
          NessieNotice(cashCopy("receiptMatch.detachEffect"))
        } else if access.move != .null {
          NessieNotice(cashCopy("voidPostedHelp"))
          FinanceDayInput(label: cashCopy("date"), value: $date, required: true)
        } else {
          NessieNotice(cashCopy("voidDraftHelp"))
        }
        NessieFormField(cashCopy("reason"), isRequired: true) { NessieTextField(cashCopy("reason"), text: $reason) }
      }
      CashSave(session: session, title: receiptAction(action), command: command, current: current) { _ in refresh() }
    }.financeUnsaved(account != nil || !reason.isEmpty
      || !date.isEmpty && (action != "postReceipt" || date != access.row["date"].text))
    .onAppear {
      if action == "postReceipt" { date = access.row["date"].text }
    }
  }

  private var command: [String: Any]? {
    var fields = access.command(action)
    if action == "postReceipt" {
      guard let account, LedgerAddress.day(date), account["currency"] == access.row["money"]["currency"]
      else { return nil }
      fields["date"] = date
      fields["accountId"] = account.id
    } else {
      let text = reason.trimmingCharacters(in: .whitespacesAndNewlines)
      guard (1...500).contains(text.utf16.count) else { return nil }
      fields["reason"] = text
      if action == "detachReceipt" {
        fields["entryId"] = access.move.id
      } else if access.move != .null {
        guard LedgerAddress.day(date) else { return nil }
        fields["date"] = date
      }
    }
    return fields
  }
}

struct ReceiptProposals: View {
  let session: FinanceSession
  let access: CashReceiptAccess
  let current: () -> Bool
  let refresh: () -> Void
  private var root: String { "cash/receipts/" + access.row.id }

  var body: some View {
    FinanceProposalFeed(session: session, path: root + "/proposals?include=voiding",
                        title: financeCopy("cashEffects.approvals"), target: session.route.params["proposal"],
                        current: current, refresh: refresh, accepts: accepts, canApprove: canApprove,
                        label: { receiptAction(posting($0) ? "postReceipt" : "voidReceipt") },
                        open: { session.open(cashReceipts + access.row.id + "?proposal=" + $0) }, review: review)
  }

  private func posting(_ row: ChatValue) -> Bool { row["operation"].text == "finance.cash.post_receipt" }

  private func accepts(_ row: ChatValue) -> Bool {
    let data = row["review"]
    if posting(row) {
      return data["receiptId"].text == access.row.id && UUID(uuidString: data["accountId"].text) != nil
        && !data["money"]["amount"].text.isEmpty && !data["accountName"].text.isEmpty
    }
    return row["operation"].text == "finance.cash.void_receipt" && data["command"]["action"].text == "voidReceipt"
      && data["command"]["receiptId"].text == access.row.id
  }

  private func canApprove(_ row: ChatValue) -> Bool {
    let data = row["review"]
    if posting(row) { return access.post && data["revision"] == access.row["revision"] }
    return access.void && data["command"]["expectedRevision"] == access.row["revision"]
  }

  @ViewBuilder private func review(_ row: ChatValue, valid: @escaping () -> Bool) -> some View {
    if posting(row) {
      let data = row["review"]
      NessieNotice(financeCopy("cash.postReceiptHelp", ["amount": financeAmount(data["money"])])).nessiePageMargin()
      NessieSection(data["label"].text) {
        NessieValueRow(cashCopy("amount"), value: financeAmount(data["money"]))
        NessieValueRow(cashCopy("account"), value: data["accountName"].text)
        NessieValueRow(cashCopy("paidDate"), value: data["date"].text)
      }
    } else {
      CashEffectReview(session: session, row: row, valid: valid)
    }
  }
}
