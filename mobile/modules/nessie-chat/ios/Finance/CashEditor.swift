import NessieUI
import SwiftUI

struct CashEditor: View {
  let session: FinanceSession

  var body: some View {
    FinanceRead(session: session, load: load) { page, current, refresh in
      NessieScreen(surface: .grouped, content: {
        FinanceBusinessRow()
        CashEditorContent(session: session, page: page, current: current, refresh: refresh)
      })
    }
  }

  private func load() async throws -> ChatValue {
    if let account = session.route.recordID {
      return try await session.cashPage("transactions", filters: ["accountId": account.lowercased()])
    }
    return try await session.cashPage(session.route.cashArea)
  }
}

private struct CashEditorContent: View {
  let session: FinanceSession
  let page: ChatValue
  let current: () -> Bool
  let refresh: () -> Void
  @State private var draft: CashEntry
  @State private var start: CashEntry
  @State private var busy = false
  @State private var saved: String?
  @State private var duplicate: String?
  @State private var uncertain: String?
  @State private var errorKey: String?

  init(session: FinanceSession, page: ChatValue, current: @escaping () -> Bool, refresh: @escaping () -> Void) {
    self.session = session
    self.page = page
    self.current = current
    self.refresh = refresh
    let today = DateFormatter.financeDay.string(from: Date())
    let entry = CashEntry(action: session.route.cashAction, page: page, today: today)
    _draft = State(initialValue: entry)
    _start = State(initialValue: entry)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let errorKey { NessieErrorState(financeCopy(errorKey), layout: .inline) }
      if let saved {
        NessieNotice(cashCopy("saved"), tone: .success)
        NessieButton(cashCopy("operationOpen")) { if current() { session.open(saved) } }
      } else if let uncertain {
        NessieButton(cashCopy("operationLookup"), fullWidth: true) {
          if current() { session.open("/finance/live/cash/operations?key=" + uncertain) }
        }
      } else if !draft.allowed(page) {
        NessieErrorState(cashCopy(page["write"].yes ? "conflict" : "denied"), retry: refresh)
      } else {
        if draft.fixed != .null { NessieNotice(draft.fixed["title"].text) }
        CashEditorFields(session: session, draft: $draft, allowed: { current() && !busy }, changed: clearError)
        if let duplicate {
          NessieButton(cashCopy("openExistingSupplier"), fullWidth: true) {
            if current() { session.open("/finance/live/cash/suppliers/" + duplicate) }
          }
        }
        NessieButton(cashCopy("action." + draft.action), variant: .primary, fullWidth: true,
                     isLoading: busy, action: submit).disabled(draft.command == nil)
      }
    }
    .disabled(busy)
    .nessiePageMargin()
    .financeUnsaved(saved == nil && uncertain == nil && draft != start)
  }

  private func clearError() {
    errorKey = nil
    duplicate = nil
  }

  private func submit() {
    guard !busy, current(), saved == nil, uncertain == nil, draft.allowed(page),
      let command = draft.command else { return }
    clearError()
    busy = true
    Task {
      defer { busy = false }
      var request: String?
      do {
        let result = try await session.submit("cash", command: command, current: current,
          reserved: { request = $0 }, accept: { UUID(uuidString: $0["resultId"].text) != nil })
        let area = ["entry", "transfer"].contains(draft.action) ? "transactions" : session.route.cashArea
        let address = "/finance/live/cash/" + area + "/" + result["resultId"].text
        saved = address
        if current() { session.open(address) }
      } catch {
        errorKey = cashFailure(error)
        if errorKey == "employee.uncertain" { uncertain = request }
        if draft.action == "supplier", let failure = error as? ChatFailure,
          ["FINANCE_CASH_DUPLICATE_SUPPLIER", "FINANCE_CASH_SUPPLIER_REFERENCE_CONFLICT"].contains(failure.code),
          FinanceTeamRead(session: session).selected(failure.details),
          UUID(uuidString: failure.details["supplierId"].text) != nil {
          duplicate = failure.details["supplierId"].text
        }
      }
    }
  }
}

func cashFailure(_ error: Error) -> String {
  let keys = [
    "FINANCE_CASH_DUPLICATE_SUPPLIER": "duplicateSupplier",
    "FINANCE_CASH_SUPPLIER_REFERENCE_CONFLICT": "supplierReferenceConflict",
    "FINANCE_CASH_DUPLICATE_RECEIPT": "duplicateReceipt",
    "FINANCE_CASH_RECEIPT_LINE_TOTAL": "receiptLineTotal",
    "FINANCE_CASH_RECEIPT_FILE": "receiptFile",
    "FINANCE_CASH_RECEIPT_UPGRADE_REQUIRED": "receiptLines.upgradeRequired",
    "FINANCE_CASH_MATCHED_RECEIPT": "matchedReceipt",
    "FINANCE_CASH_RECEIPT_CURRENCY": "receiptCurrency",
    "STORAGE_QUOTA_EXCEEDED": "storageQuota",
    "FINANCE_CASH_STORAGE_QUOTA": "storageQuota",
    "FINANCE_CASH_RECEIPT_CREDITS": "receiptCredits",
    "FINANCE_CASH_CLOSED_PERIOD": "closedPeriod",
    "FINANCE_CASH_ACCOUNT_ARCHIVED": "accountArchived",
    "FINANCE_CASH_ACCOUNT_HAS_SCHEDULES": "accountHasSchedules",
    "FINANCE_CASH_MATCHED_ENTRY": "matchedEntry",
    "FINANCE_CASH_REVERSED_ENTRY": "reversedEntry",
    "FINANCE_CASH_NOT_FOUND": "recordMissing"
  ]
  if let failure = error as? ChatFailure, let key = keys[failure.code] { return "cash." + key }
  return financeFailure(error)
}
