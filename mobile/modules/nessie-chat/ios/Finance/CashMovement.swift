import NessieUI
import SwiftUI

struct CashMovement: View {
  let session: FinanceSession
  private var id: String { session.route.recordID ?? "" }
  @State private var reversing = false
  @State private var date = ""
  @State private var memo = ""

  var body: some View {
    FinanceRead(session: session, load: load) { page, current, refresh in
      let row = page["selectedEntry"]
      let reverse = page["write"].yes && row["canReverse"].yes
      FinanceScreen(refresh: { refresh() }, content: {
        CashProposalList(session: session, area: "transactions", entry: id, permitted: reverse,
                         current: current, refresh: refresh)
        facts(row)
        CashClassification(session: session, id: id, allowed: current)
        if reverse {
          reversal(row, current: current)
        } else if page["write"].yes && ["receiptId", "reversesId", "reversedById"].allSatisfy({ row[$0] == .null }) {
          NessieNotice(cashCopy("matchedEntry")).nessiePageMargin()
        }
        if page["reconcile"].yes {
          if row["locked"].yes {
            NessieNotice(cashCopy("closedPeriod")).nessiePageMargin()
          } else if row["kind"].text == "entry", row["receiptId"] == .null, row["payableBill"] == .null,
            row["amount"].text.hasPrefix("-") {
            CashReceiptMatch(session: session, source: "entry", id: id, current: current, refresh: refresh)
          }
        }
        links(row, current: current)
      })
    }
  }

  private func load() async throws -> ChatValue {
    let page = try await session.cashPage("transactions", filters: ["entryId": id])
    let row = page["selectedEntry"]
    guard row.id == id, LedgerAddress.day(row["date"].text), financeScales[row["currency"].text] != nil,
      !row["amount"].text.isEmpty else { throw URLError(.badServerResponse) }
    return page
  }

  private func facts(_ row: ChatValue) -> some View {
    NessieSection(row["title"].text) {
      NessieValueRow(cashCopy("date"), value: financeDate(row["date"].text))
      NessieValueRow(cashCopy("amount"), value: financeAmount(row))
      let kind = row["kind"].text
      NessieValueRow(cashCopy("kindLabel"), value: cashCopy("kind." + (kind.isEmpty ? "entry" : kind)))
      NessieValueRow(cashCopy("status"), value: cashCopy(row["matched"].yes ? "matched" : "unmatched"))
      if !row["reference"].text.isEmpty { NessieValueRow(cashCopy("supplier"), value: row["reference"].text) }
      if !row["transferAccount"].text.isEmpty {
        NessieValueRow(cashCopy("transferAccount"), value: row["transferAccount"].text)
      }
    }
  }

  private func links(_ row: ChatValue, current: @escaping () -> Bool) -> some View {
    let fields = [("accountId", "accounts", "account"), ("transferEntryId", "transactions", "openTransferLeg"),
                  ("transferFeeId", "transactions", "openTransferFee"),
                  ("transferFeeForId", "transactions", "openFeeTransfer"),
                  ("reversesId", "transactions", "openOriginal"), ("reversedById", "transactions", "openReversal"),
                  ("receiptId", "receipts", "openReceipt"), ("scheduleId", "schedules", "openSchedule"),
                  ("statementLineId", "reconciliation", "openStatementLine")]
    return NessieSection {
      ForEach(fields.indices, id: \.self) { index in
        let (field, area, name) = fields[index]
        let id = row[field].text
        if UUID(uuidString: id) != nil {
          let title = name == "account" && !row["account"].text.isEmpty ? row["account"].text : cashCopy(name)
          FinanceLeaveRow(label: title) {
            let suffix = field == "statementLineId" ? "?tab=matched" : ""
            if current() { session.open("/finance/live/cash/" + area + "/" + id + suffix) }
          }
        }
      }
      let bill = row["payableBill"]
      if UUID(uuidString: bill.id) != nil, UUID(uuidString: bill["supplierId"].text) != nil {
        FinanceLeaveRow(label: financeCopy("payables.openBill")) {
          if current() { session.open("/finance/live/cash/suppliers/" + bill["supplierId"].text + "?bill=" + bill.id) }
        }
      }
    }
  }

  private func reversal(_ row: ChatValue, current: @escaping () -> Bool) -> some View {
    let transfer = row["transferEntryId"] != .null || row["transferFeeForId"] != .null
    let title = cashCopy(transfer ? "action.reverseTransfer" : "action.reverseEntry")
    let fee = row["transferFeeId"] != .null || row["transferFeeForId"] != .null
    return NessieDisclosure(title, isExpanded: $reversing) {
      NessieNotice(cashCopy(transfer ? "reverseTransferHint" : "reverseHint"), tone: .warning)
      if fee { NessieNotice(cashCopy("reverseFeeHelp"), tone: .warning) }
      FinanceDayInput(label: cashCopy("date"), value: $date, required: true)
      NessieFormField(cashCopy("description"), isRequired: true) {
        NessieTextField(cashCopy("description"), text: $memo)
      }
      let command = ledgerText(memo).map { ["action": "reverseEntry", "date": date, "description": $0, "entryId": id] }
      CashSave(session: session, title: title, command: date.isEmpty ? nil : command, current: current) {
        session.open("/finance/live/cash/transactions/" + $0)
      }
    }.nessiePageMargin().financeUnsaved(!date.isEmpty || !memo.isEmpty)
  }
}

struct CashSave: View {
  let session: FinanceSession
  let title: String
  var path = "cash"
  let command: [String: Any]?
  let current: () -> Bool
  let saved: (String) -> Void
  @State private var busy = false
  @State private var done = false
  @State private var error: String?
  @State private var pending: String?
  @State private var duplicate: String?

  var body: some View {
    if let error { NessieErrorState(financeCopy(error), layout: .inline) }
    if let duplicate {
      NessieButton(cashCopy("receiptLines.openKept")) { if current() { session.open(cashReceipts + duplicate) } }
    }
    if let pending {
      NessieButton(cashCopy("operationLookup"), fullWidth: true) {
        if current() { session.open("/finance/live/cash/operations?key=" + pending) }
      }
    } else if done {
      NessieNotice(cashCopy("saved"), tone: .success)
    } else {
      NessieButton(title, variant: .primary, fullWidth: true, action: save).disabled(command == nil || busy)
    }
  }

  private func save() {
    guard !done, !busy, pending == nil, current(), let command else { return }
    busy = true
    error = nil
    duplicate = nil
    Task {
      defer { busy = false }
      var key: String?
      do {
        let result = try await session.submit(path, command: command, current: current, reserved: { key = $0 },
                                              accept: { UUID(uuidString: $0["resultId"].text) != nil })
        done = true
        if current() { saved(result["resultId"].text) }
      } catch {
        self.error = cashFailure(error)
        if self.error == "cash.duplicateReceipt", let details = (error as? ChatFailure)?.details,
          FinanceTeamRead(session: session).selected(details), UUID(uuidString: details["receiptId"].text) != nil {
          duplicate = details["receiptId"].text
        }
        if self.error == "employee.uncertain" { pending = key }
      }
    }
  }
}

struct CashReceiptMatch: View {
  let session: FinanceSession
  let source: String
  let id: String
  let current: () -> Bool
  let refresh: () -> Void
  @State private var expanded = false
  @State private var page = 1
  @State private var selected: ChatValue?

  var body: some View {
    let key = source == "entry" ? "findReceipt" : "findExpense"
    NessieDisclosure(cashCopy("receiptMatch." + key), isExpanded: $expanded) {
      if expanded {
        NessieNotice(cashCopy("receiptMatch.eligibility"))
        FinanceRead(session: session, load: load) { data, valid, _ in
          let rows = data["candidates"].items
          if rows.isEmpty { NessieNotice(cashCopy("receiptMatch.empty")) }
          ForEach(rows, id: \.id) { row in
            NessieButton(label(row), fullWidth: true) { if valid() && current() { selected = row } }
          }
          if page > 1 || data["hasNext"].yes {
            NessiePager(page: page, hasNext: data["hasNext"].yes,
                        onPrevious: { selected = nil; page -= 1 }, onNext: { selected = nil; page += 1 })
          }
          if let selected {
            if rows.contains(selected) {
              confirmation(selected, valid: valid)
            } else { NessieNotice(cashCopy("conflict"), tone: .warning) }
            NessieButton(financeCopy("cancel")) { self.selected = nil }
          }
        }.id(page)
      }
    }.nessiePageMargin()
  }

  private func label(_ row: ChatValue) -> String {
    [row["title"].text, row["account"].text, row["date"].text, row["supplier"].text]
      .filter { !$0.isEmpty }.joined(separator: " · ")
  }

  @ViewBuilder private func confirmation(_ choice: ChatValue, valid: @escaping () -> Bool) -> some View {
    let command: [String: Any] = ["action": "matchReceipt", "receiptId": source == "entry" ? choice.id : id,
                                  "entryId": source == "entry" ? id : choice.id,
                                  "expectedRevision": choice["receiptRevision"].count]
    NessieNotice(cashCopy("receiptMatch.effect"), title: label(choice))
    CashSave(session: session, title: cashCopy("receiptMatch.attach"), command: command,
             current: { current() && valid() }, saved: { _ in refresh() }).id(choice)
  }

  private func load() async throws -> ChatValue {
    let data = try await session.scoped("cash/receipt-matches/" + source + "/" + id + "?page=" + String(page))
    guard data["source"].text == source, data["sourceId"].text == id, data["page"].count == page,
      case .array(let rows) = data["candidates"],
      rows.allSatisfy({ UUID(uuidString: $0.id) != nil && (1...Int(Int32.max)).contains($0["receiptRevision"].count) })
    else { throw URLError(.badServerResponse) }
    return data
  }
}
