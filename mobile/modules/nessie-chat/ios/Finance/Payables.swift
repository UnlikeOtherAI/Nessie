import NessieUI
import SwiftUI

func payableCopy(_ key: String) -> String { financeCopy("payables." + key) }
let supplierRoot = "/finance/live/cash/suppliers/"

struct Payables: View {
  let session: FinanceSession
  @State private var draft: PayableDraft?
  @State private var since = ""
  @State private var until = ""
  @State private var expanded = false

  private var route: FinanceRoute { session.route }
  private var supplier: String { route.recordID ?? "" }
  private var billID: String { route.params["bill"]?.lowercased() ?? "" }

  var body: some View {
    FinanceRead(session: session, load: load) { page, valid, refresh in
      NessieScreen(surface: .grouped, onRefresh: { await MainActor.run { refresh() } }, content: {
        let open: (String) -> Void = { if valid() { session.open($0) } }
        let bill = page["selectedBill"]
        if let draft {
          if draft.allowed(page) {
            PayableForm(session: session, draft: draft, current: valid, cancel: { self.draft = nil }, saved: { id in
              self.draft = nil
              if billID.isEmpty || route.page > 1 {
                open(route.path + "?bill=" + (billID.isEmpty ? id : billID))
              } else { refresh() }
            })
          } else {
            NessieButton(payableCopy("reviewUpdatedBill")) { self.draft = nil; refresh() }.nessiePageMargin()
          }
        } else {
          if supplier.isEmpty { filters(open) } else {
            PayableProposals(session: session, supplier: supplier, bill: bill, write: page["write"].yes,
                             current: valid, refresh: refresh)
          }
          if bill == .null {
            inventory(page, open: open)
          } else {
            details(page, open: open)
            activity(page, open: open)
          }
          pager(page, open: open)
        }
      })
    }
  }

  private func load() async throws -> ChatValue {
    let params = route.params
    var fields = ["page": String(route.page)]
    let unpaid = supplier.isEmpty
    if unpaid {
      fields["since"] = params["since"]
      fields["until"] = params["until"]
    } else {
      fields["supplierId"] = supplier
      fields["billId"] = billID
    }
    let path = unpaid ? "cash/payables/unpaid" : "cash/payables"
    let page = try await session.scoped(financePath(path, fields))
    guard case .array = page["bills"], case .array = page["balances"],
      (0...Int(Int32.max)).contains(page["count"].count) else { throw URLError(.badServerResponse) }
    if unpaid {
      let last = max(1, (page["count"].count + 24) / 25)
      guard page["page"].count == min(route.page, last), page["since"].text == (params["since"] ?? ""),
        page["until"].text == (params["until"] ?? ""), page["selectedBill"] == .null else {
        throw URLError(.badServerResponse)
      }
    } else {
      guard page["page"].count == route.page, page["supplier"].id == supplier, case .flag = page["write"],
        page["selectedBill"].id == billID else { throw URLError(.badServerResponse) }
    }
    return page
  }

  private func filters(_ open: @escaping (String) -> Void) -> some View {
    let detail = financeFilterPeriod(route.params["since"], route.params["until"])
    return NessieDisclosure(financeCopy("financeHelp.terms.filters"), detail: detail, isExpanded: $expanded) {
      FinanceDayInput(label: cashCopy("from"), value: $since, required: false)
      FinanceDayInput(label: cashCopy("to"), value: $until, required: false)
      NessieButton(cashCopy("search")) {
        open(financePath(route.path, ["since": since, "until": until, "entityId": route.params["entityId"] ?? ""]))
      }.disabled(!until.isEmpty && since > until)
      NessieButton(financeCopy("operations.audit.clearFilters")) {
        open(financePath(route.path, route.params.filter { $0.key == "entityId" }))
      }
    }.nessiePageMargin().onAppear {
      since = route.params["since"] ?? ""
      until = route.params["until"] ?? ""
    }
  }

  @ViewBuilder private func inventory(_ page: ChatValue, open: @escaping (String) -> Void) -> some View {
    let rows = page["bills"].items
    let name = page["supplier"]["name"].text
    NessieSection(supplier.isEmpty ? payableCopy("outstanding") : name) {
      if supplier.isEmpty {
        NessieListRow(financeCopy("menu.suppliers"), accessory: .chevron) { open("/finance/live/cash/suppliers") }
      } else if !page["supplier"]["reference"].text.isEmpty {
        NessieValueRow(cashCopy("reference"), value: page["supplier"]["reference"].text)
      }
      ForEach(page["balances"].items, id: \.self) { balance in
        NessieValueRow(payableCopy("outstanding"), value: financeAmount(balance))
      }
      if !supplier.isEmpty && page["write"].yes { action("bill", .null) }
    }
    if rows.isEmpty { NessieEmptyState(cashCopy("empty")) } else {
      NessieSection(payableCopy("billsTab")) {
        ForEach(rows, id: \.id) { row in
          let title = [row["supplierName"].text, row["reference"].text].filter { !$0.isEmpty }
          let status = row["voidedOn"] == .null ? payableCopy("outstanding") + " " + financeAmount(row["due"])
            : cashCopy("voided")
          let owner = supplier.isEmpty ? row["supplierId"].text : supplier
          let facts = [financeDate(row["dueOn"].text), financeAmount(row["total"]), status]
          NessieListRow(title.joined(separator: " · "), subtitle: facts.joined(separator: " · "), accessory: .chevron) {
            open(supplierRoot + owner + "?bill=" + row.id)
          }
        }
      }
    }
  }

  private func details(_ page: ChatValue, open: @escaping (String) -> Void) -> some View {
    let bill = page["selectedBill"]
    return NessieSection(bill["reference"].text) {
      NessieListRow(page["supplier"]["name"].text, accessory: .chevron) { open(route.path) }
      NessieValueRow(payableCopy("issuedOn"), value: financeDate(bill["issuedOn"].text))
      NessieValueRow(payableCopy("dueOn"), value: financeDate(bill["dueOn"].text))
      NessieValueRow(cashCopy("amount"), value: financeAmount(bill["total"]))
      NessieValueRow(payableCopy("outstanding"), value: financeAmount(bill["due"]))
      if bill["voidedOn"] != .null {
        NessieValueRow(cashCopy("voided"), value: financeDate(bill["voidedOn"].text))
      }
      if bill["sourceReceiptId"] != .null {
        NessieListRow(payableCopy("source"), accessory: .chevron) { open(cashReceipts + bill["sourceReceiptId"].text) }
      }
      if page["write"].yes {
        if (Decimal(string: bill["due"]["amount"].text) ?? 0) > 0 {
          action("payment", bill)
          action("credit", bill)
        }
        if bill["canVoid"].yes { action("voidBill", bill) }
      }
    }
  }

  private func activity(_ page: ChatValue, open: @escaping (String) -> Void) -> some View {
    let bill = page["selectedBill"]
    let items = bill["adjustments"].items
    return NessieSection(payableCopy("activity")) {
      if items.isEmpty { NessieNotice(cashCopy("empty")) }
      ForEach(items, id: \.id) { item in
        let kind = item["kind"].text
        let name = item["allocation"].yes ? (kind == "reversal" ? "detachedDebit" : "linkedDebit") : kind
        let parts = [payableCopy("kind." + name), financeDate(item["date"].text), financeAmount(item["money"]),
                     item["reversesReference"].text].filter { !$0.isEmpty }
        NessieListRow(item["reference"].text, subtitle: parts.joined(separator: " · "))
        if item["entryId"] != .null {
          NessieListRow(payableCopy("openMovement"), accessory: .chevron) {
            open(CashPlanAddress.root + "transactions/" + item["entryId"].text)
          }
        }
        if page["write"].yes && item["canReverse"].yes {
          action(kind == "credit" ? "reverseCredit" : "reversal", bill, adjustment: item)
        }
      }
    }
  }

  private func action(_ name: String, _ bill: ChatValue, adjustment: ChatValue = .null) -> some View {
    let value = PayableDraft(action: name, supplier: supplier, bill: bill, adjustment: adjustment)
    return NessieButton(payableCopy(value.title), fullWidth: true) { draft = value }
  }

  private func pager(_ data: ChatValue, open: @escaping (String) -> Void) -> some View {
    let page = data["page"].count
    let total = billID.isEmpty ? data["count"].count : data["selectedBill"]["adjustmentCount"].count
    let jump: (Int) -> Void = { next in
      var params = route.params
      params["page"] = String(next)
      open(financePath(route.path, params))
    }
    return NessiePager(page: page, hasNext: page * 25 < total, onPrevious: { jump(page - 1) },
                       onNext: { jump(page + 1) }).nessiePageMargin()
  }
}
