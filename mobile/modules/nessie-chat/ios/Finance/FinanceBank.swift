import NessieUI
import SwiftUI

func bankCopy(_ key: String, _ values: [String: String] = [:]) -> String { financeCopy("bank." + key, values) }

struct BankScope {
  let session: FinanceSession
  let route: BankAddress
  let data: ChatValue
  let current: () -> Bool
  let refresh: () -> Void

  var row: ChatValue { data["rows"].items.first ?? .null }
  var write: Bool { data["reconcile"].yes }

  func path(_ tab: String, record: String? = nil, statement: String? = nil) -> String {
    var fields = ["tab": tab]
    fields["entityId"] = route.params["entityId"]
    fields["account"] = route.account
    fields["statement"] = statement
    return financePath(BankAddress.root + (record.map { "/" + $0 } ?? ""), fields)
  }

  func open(_ path: String) { if current() { session.open(path) } }

  func entry(_ id: String) { open(CashPlanAddress.root + "transactions/" + id) }

  func statement(_ id: String) { open(path("statements", record: id)) }
}

struct FinanceBank: View {
  let session: FinanceSession

  var body: some View {
    if let route = BankAddress(path: session.route.path, params: session.route.params) {
      FinanceRead(session: session, load: { try await load(route) }, content: { page, valid, refresh in
        let scope = BankScope(session: session, route: route, data: page, current: valid, refresh: refresh)
        FinanceScreen(refresh: { refresh() }, content: {
          if route.importing {
            if !scope.write || page["selectedAccount"]["archived"].yes {
              NessieNotice(cashCopy(scope.write ? "accountArchived" : "denied")).nessiePageMargin()
            } else { BankImport(scope: scope) }
          } else if route.record != nil && scope.row == .null {
            NessieNotice(bankCopy("missing")).nessiePageMargin()
          } else if route.record == nil {
            BankInventory(scope: scope)
          } else {
            BankProposals(scope: scope)
            if route.statements {
              BankStatement(scope: scope)
            } else { BankLine(scope: scope) }
          }
        })
      })
    }
  }

  private func load(_ route: BankAddress) async throws -> ChatValue {
    let data = try await session.cashPage("reconciliation", page: route.page, filters: route.filters)
    guard data["rows"].items.allSatisfy({ row in
      let account = row["accountId"].text
      return (route.record == nil || row.id == route.record) && UUID(uuidString: account) != nil
        && (route.account == nil || account == route.account) && financeCurrencies.contains(row["currency"].text)
        && (route.statements ? row["statement"].id == row.id : row["statement"] == .null)
    }) else { throw URLError(.badServerResponse) }
    return data
  }
}

private struct BankInventory: View {
  let scope: BankScope
  @State private var search = ""
  @State private var showing = false
  @State private var tools = false
  @Environment(\.financeLeave) private var leave
  private var route: BankAddress { scope.route }

  private func go(_ path: String) {
    let move = { scope.open(path) }
    if let leave { leave.go(move) } else { move() }
  }

  var body: some View {
    NessieTabStrip(selection: Binding(get: { route.tab }, set: { go(scope.path($0)) }),
                   tabs: BankAddress.tabs.map { NessieTab($0, bankCopy($0)) })
    NessieSection {
      NessieDisclosure(financeCopy("common.header.moreActions"), isExpanded: $tools) {
        if scope.write && !scope.data["selectedAccount"]["archived"].yes {
          NessieButton(cashCopy("action.import"), variant: .primary, fullWidth: true) {
            go(scope.path(route.tab, record: "import"))
          }
        }
        NessieListRow(financeCopy("bankSettings.tabs.banks"), accessory: .chevron) {
          go("/admin/finance")
        }
      }
    }
    filters
    BankProposals(scope: scope)
    let rows = scope.data["rows"].items
    if rows.isEmpty {
      NessieEmptyState(bankCopy("empty." + route.tab))
    } else {
      NessieSection(bankCopy(route.tab)) {
        ForEach(rows, id: \.id) { row in
          let state = bankCopy(row["statement"]["closed"].yes ? "closed" : "open")
          let parts = [row["account"].text, financeDate(row["date"].text), row["reference"].text]
          let file = row["statement"]["filename"].text
          let title = route.statements ? (file.isEmpty ? bankCopy("pasted") : file) : row["title"].text
          NessieDataRow(title, subtitle: parts.filter { !$0.isEmpty }.joined(separator: " · "),
                        amount: financeAmount(row), status: route.statements ? state : nil) {
            go(scope.path(route.tab, record: row.id))
          }
        }
      }
    }
    NessiePager(page: route.page, hasNext: route.page * 25 < scope.data["total"].count,
                onPrevious: { jump(route.page - 1) }, onNext: { jump(route.page + 1) }).nessiePageMargin()
  }

  private func jump(_ next: Int) {
    var params = route.params
    params["page"] = String(next)
    go(financePath(BankAddress.root, params))
  }

  private var filters: some View {
    let detail = financeFilterDetail(scope.data["selectedAccount"]["title"].text,
                                     route.params["statement"].map { _ in bankCopy("statement") },
                                     route.params["search"])
    return NessieDisclosure(financeCopy("financeHelp.terms.filters"), detail: detail, isExpanded: $showing) {
      if route.account != nil {
        NessieValueRow(cashCopy("account"), value: scope.data["selectedAccount"]["title"].text)
      }
      if route.params["statement"] != nil {
        NessieButton(bankCopy("showAllLines")) { go(scope.path(route.tab)) }
      }
      NessieTextField(cashCopy("search"), text: $search)
      NessieButton(cashCopy("search")) {
        var params = route.params
        params["page"] = nil
        params["search"] = search
        go(financePath(BankAddress.root, params))
      }.disabled(search.utf16.count > 160)
      NessieButton(financeCopy("operations.audit.clearFilters")) {
        go(financePath(BankAddress.root, ["tab": route.tab, "entityId": route.params["entityId"] ?? ""]))
      }
    }.nessiePageMargin().onAppear {
      search = route.params["search"] ?? ""
    }
  }
}
