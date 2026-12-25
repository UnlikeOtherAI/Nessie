import NessieUI
import SwiftUI

struct PayableForm: View {
  let session: FinanceSession
  @State var draft: PayableDraft
  @State private var start: PayableDraft?
  let current: () -> Bool
  let cancel: () -> Void
  let saved: (String) -> Void
  private var title: String { payableCopy(draft.title) }

  var body: some View {
    NessieSection(title) {
      if draft.bill != .null {
        NessieValueRow(draft.bill["reference"].text, value: financeAmount(draft.bill["due"]))
      }
      if draft.adjustment != .null {
        NessieValueRow(draft.adjustment["reference"].text, value: financeAmount(draft.adjustment["money"]))
      }
      if draft.action == "payment" {
        NessieFormField(payableCopy("paymentSource")) {
          NessieSelect(payableCopy("paymentSource"), selection: $draft.link,
                       options: [NessieOption(false, payableCopy("newDebit")),
                                 NessieOption(true, payableCopy("linkDebit"))])
        }
        NessieNotice(payableCopy(draft.link ? "linkDebitHelp" : "paymentHelp"))
      }
      if draft.title == "detachDebit" { NessieNotice(payableCopy("detachDebitHelp")) }
      if draft.action == "voidBill" { NessieNotice(payableCopy("voidHelp")) }
      let reason = draft.action == "voidBill" ? "voidReason" : "reversalReason"
      let label = draft.correction ? payableCopy(reason) : cashCopy("reference")
      NessieFormField(label, isRequired: true) { NessieTextField(label, text: $draft.reference) }
      if draft.link {
        PayableDebit(session: session, draft: $draft)
      } else { fields }
      CashSave(session: session, title: title, path: "cash/payables", command: draft.command,
               current: current, saved: saved)
      NessieButton(financeCopy("cancel"), action: cancel)
    }.financeUnsaved(start.map { $0 != draft } ?? false)
    .onAppear { if start == nil { start = draft } }
  }

  @ViewBuilder private var fields: some View {
    let create = draft.action == "bill"
    FinanceDayInput(label: create ? payableCopy("issuedOn") : cashCopy("date"), value: $draft.date, required: true)
    if create {
      FinanceDayInput(label: payableCopy("dueOn"), value: $draft.due, required: true)
      NessieFormField(cashCopy("currency"), isRequired: true) {
        NessieSelect(cashCopy("choose"), selection: $draft.currency,
                     options: [NessieOption("", cashCopy("choose"))] + financeCurrencies.map { NessieOption($0, $0) })
      }
    }
    if !draft.correction {
      let label = cashCopy("amount") + (draft.code.isEmpty ? "" : " (" + draft.code + ")")
      NessieFormField(label, isRequired: true) { NessieTextField(label, text: $draft.amount) }
    }
    if create {
      CashRecordChoice(session: session, field: "receipt", area: "receipts", selected: draft.receipt) {
        draft.receipt = $0
      }
    }
    if draft.action == "payment" {
      CashRecordChoice(session: session, field: "account", area: "accounts", selected: draft.account,
                       required: true, currency: draft.code) { draft.account = $0 }
    }
  }
}

private struct PayableDebit: View {
  let session: FinanceSession
  @Binding var draft: PayableDraft
  @State private var search = ""
  @State private var query = ""
  @State private var page = 1

  var body: some View {
    NessieFormField(payableCopy("findDebit")) {
      NessieTextField(payableCopy("findDebit"), text: $search)
      NessieButton(cashCopy("search")) {
        query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        page = 1
        draft.debit = nil
      }.disabled(search.utf16.count > 120)
    }
    FinanceRead(session: session, load: load) { data, valid, _ in
      let rows = data["entries"].items
      if rows.isEmpty { NessieNotice(cashCopy("empty")) }
      ForEach(rows, id: \.id) { row in
        let subtitle = [row["accountName"].text, financeDate(row["date"].text), financeAmount(row["money"])]
        NessieListRow(row["description"].text, subtitle: subtitle.joined(separator: " · ")) {
          if valid() { draft.debit = row }
        }
      }
      NessiePager(page: page, hasNext: page * 25 < data["total"].count,
                  onPrevious: { page -= 1; draft.debit = nil }, onNext: { page += 1; draft.debit = nil })
      if let debit = draft.debit {
        NessieValueRow(payableCopy("recordedDebit"), value: debit["description"].text)
        NessieValueRow(debit["accountName"].text, value: financeAmount(debit["money"]))
        NessieValueRow(cashCopy("date"), value: financeDate(debit["date"].text))
        NessieNotice(payableCopy("noCashChange"))
      }
    }.id([String(page), query])
  }

  private func load() async throws -> ChatValue {
    let fields = ["supplierId": draft.supplier, "billId": draft.bill.id, "page": String(page), "search": query]
    let data = try await session.scoped(financePath("cash/payables/payment-entries", fields))
    guard data["page"].count == page, data["billId"].text == draft.bill.id, case .array = data["entries"]
    else { throw URLError(.badServerResponse) }
    return data
  }
}
