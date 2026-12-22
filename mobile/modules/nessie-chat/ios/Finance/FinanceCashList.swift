import NessieUI
import SwiftUI

func cashCopy(_ key: String) -> String { financeCopy("cash." + key) }

func financePath(_ path: String, _ fields: [String: String]) -> String {
  let pairs = fields.filter { !$0.value.isEmpty }
  return pairs.isEmpty ? path : ClientsFinanceRead.query(path, pairs)
}

extension FinanceSession {
  func cashPage(_ area: String, page: Int = 1, filters: [String: String] = [:]) async throws -> ChatValue {
    var fields = filters
    fields["area"] = area
    fields["page"] = String(page)
    let value = try await scoped(financePath("cash", fields))
    guard value["read"].yes, case .flag = value["write"], case .flag = value["reconcile"],
      value["area"].text == area, value["page"] == .number(Double(page)),
      (0...Int(Int32.max)).contains(value["total"].count),
      case .array(let rows) = value["rows"], rows.count <= 25, rows.count <= value["total"].count,
      Set(rows.map(\.id)).count == rows.count, rows.allSatisfy({ UUID(uuidString: $0.id) != nil }),
      filters["accountId"] == nil || value["selectedAccount"].id == filters["accountId"],
      filters["entryId"] == nil || value["selectedEntry"].id == filters["entryId"] else {
      throw URLError(.badServerResponse)
    }
    return value
  }
}

struct FinanceCashList: View {
  let session: FinanceSession
  @State private var showingActions = false
  private var route: FinanceRoute { session.route }
  private var area: String { route.recordID == nil ? route.cashArea : "transactions" }
  private var root: String { "/finance/live/cash/" }

  var body: some View {
    FinanceRead(session: session, load: load) { page, current, refresh in
      NessieScreen(surface: .grouped, onRefresh: { await MainActor.run { refresh() } }, content: {
        let open: (String) -> Void = { if current() { session.open($0) } }
        if route.recordID != nil { account(page, open: open) }
        actions(page, open: open)
        FinanceCashFilters(session: session, page: page, open: open)
        if route.recordID == nil && ["accounts", "transactions"].contains(area) {
          CashProposalList(session: session, area: area, permitted: page["write"].yes,
                           current: current, refresh: refresh)
        }
        inventory(page, open: open)
      })
    }
  }

  private func load() async throws -> ChatValue {
    let params = route.params
    var filters = params.filter { ["search", "since", "until", "categoryId", "tagId"].contains($0.key) }
    if let account = route.recordID { filters["accountId"] = account.lowercased() }
    if let schedule = params["schedule"] {
      filters["scheduleId"] = schedule
      filters["includeScheduleName"] = "true"
    }
    if area == "receipts", params["status"] != "all" { filters["receiptStatus"] = params["status"] ?? "auto" }
    return try await session.cashPage(area, page: route.page, filters: filters)
  }

  @ViewBuilder private func actions(_ page: ChatValue, open: @escaping (String) -> Void) -> some View {
    let add = ["accounts": "account", "transactions": "entry", "receipts": "receipt", "suppliers": "supplier"]
    let writable = page["write"].yes && !page["selectedAccount"]["archived"].yes
    if writable, let name = add[area] {
      NessieButton(cashCopy("action." + name), variant: .primary, fullWidth: true) {
        open(financePath(route.path + "/edit/" + name, route.params))
      }.nessiePageMargin()
    }
    if area == "transactions" {
      NessieSection {
        let title = route.recordID == nil ? financeCopy("common.header.moreActions") : cashCopy("manageAccount")
        NessieDisclosure(title, isExpanded: $showingActions) {
          if writable {
            link(cashCopy("action.transfer"), financePath(route.path + "/edit/transfer", route.params), open)
          }
          if let id = route.recordID {
            link(financeCopy("menu.schedules"), root + "schedules?account=" + id, open)
            if page["write"].yes {
              let change = writable ? "archiveAccount" : "reactivateAccount"
              ForEach(["renameAccount", change], id: \.self) { name in
                link(cashCopy("action." + name), financePath(route.path + "/edit/" + name, route.params), open)
              }
            }
          } else {
            link(financeCopy("menu.templates"), root + "templates", open)
            link(financeCopy("menu.schedules"), root + "schedules", open)
          }
        }
      }
    }
    if route.recordID == nil {
      switch area {
      case "receipts" where page["write"].yes:
        FinanceRead(session: session, load: pending, content: { count, valid, _ in
          review(count: count) { if valid() { open($0) } }
        })
      case "accounts":
        NessieSection { link(financeCopy("bankSettings.tabs.banks"), "/admin/finance", open) }
      case "suppliers":
        NessieSection { link(financeCopy("payables.billsTab"), root + "suppliers/bills", open) }
      default: EmptyView()
      }
    }
  }

  private func pending() async throws -> Int? {
    let data = try? await session.scoped("expense-review/count")
    return data?["pending"].count
  }

  private func review(count: Int?, open: @escaping (String) -> Void) -> some View {
    let total = count.map { " (" + String($0) + ")" } ?? ""
    return NessieSection {
      link(financeCopy("employee.queue") + total, root + "receipts?tab=review", open)
    }
  }

  private func link(_ label: String, _ path: String, _ open: @escaping (String) -> Void) -> some View {
    NessieListRow(label, accessory: .chevron) { open(path) }
  }

  @ViewBuilder private func account(_ page: ChatValue, open: @escaping (String) -> Void) -> some View {
    let row = page["selectedAccount"]
    let archived = row["archived"].yes
    NessieSection(row["title"].text) {
      NessieValueRow(cashCopy("status"), value: cashCopy(archived ? "archived" : "active"))
      NessieValueRow(cashCopy("opening"), value: financeAmount(row, amount: row["opening"].text))
      NessieValueRow(cashCopy(route.params["until"] == nil ? "balance" : "balanceThrough"), value: financeAmount(row))
      link(cashCopy("reconciliation"), root + "reconciliation?tab=unmatched&account=" + row.id, open)
    }
  }

  @ViewBuilder private func inventory(_ page: ChatValue, open: @escaping (String) -> Void) -> some View {
    let rows = page["rows"].items
    if rows.isEmpty { NessieEmptyState(cashCopy("empty")) } else {
      NessieSection(financeCopy("menu." + area)) {
        ForEach(rows, id: \.id) { row in
          NessieDataRow(
            row["title"].text, subtitle: subtitle(row),
            amount: row["amount"] == .null ? nil : financeAmount(row), status: status(row)
          ) { open(root + area + "/" + row.id) }
        }
      }
    }
    let next = route.page
    NessiePager(page: next, hasNext: next * 25 < page["total"].count,
                onPrevious: { open(address(next - 1)) }, onNext: { open(address(next + 1)) }).nessiePageMargin()
  }

  private func address(_ page: Int) -> String {
    var params = route.params
    params["page"] = String(page)
    return financePath(route.path, params)
  }

  private func subtitle(_ row: ChatValue) -> String {
    let kind = row["kind"].text
    return [financeDate(row["date"].text), row["reference"].text, route.recordID == nil ? row["account"].text : "",
            row["transferAccount"].text, kind.isEmpty ? "" : cashCopy("kind." + kind)]
      .filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private func status(_ row: ChatValue) -> String? {
    switch area {
    case "accounts": return cashCopy(row["archived"].yes ? "archived" : "active")
    case "transactions": return cashCopy(row["matched"].yes ? "matched" : "unmatched")
    case "receipts":
      let key = row["receiptStatus"].text
      return cashCopy(key.isEmpty ? (row["matched"].yes ? "posted" : "unposted") : key)
    default: return nil
    }
  }
}
