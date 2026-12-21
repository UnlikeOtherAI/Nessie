import NessieUI
import SwiftUI

func customerCopy(_ key: String) -> String { financeCopy("live." + key) }

struct FinanceCustomers: View {
  let session: FinanceSession
  @State private var search = ""
  @State private var query = ""
  @State private var cursors = [String]()
  @State private var fence = ChatValue.null
  @State private var version = 0
  private var target: CustomerAddress? { CustomerAddress(session.route.path) }
  private var role: String { session.route.params["role"] ?? "business" }
  private var selection: CustomerSearch { .init(role: role, query: query, cursors: cursors, source: fence) }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await MainActor.run { version += 1 } }, content: {
      if target == nil { filters }
      let reader = CustomerRead(session: session, selection: selection, target: target)
      FinanceRead(session: session, retireOnRenewal: true, load: reader.load) { result, valid, refresh in
        if !result.state.isEmpty {
          problem(result, current: valid, refresh: refresh)
        } else if target == nil {
          inventory(result, current: valid)
        } else if let row = result.rows.first {
          NessieSection(title(row)) {
            ForEach(row.fields.indices, id: \.self) { index in
              NessieValueRow(row.fields[index].label, value: row.fields[index].value)
            }
            NessieListRow(customerCopy("openClient"), accessory: .chevron) {
              if valid() { session.open(row.link.crm) }
            }
          }
        }
      }.id([String(version), role, query] + cursors)
      if let target, target.team == session.api.teamID {
        let link = CustomerLink(reference: target.reference(session.api.organizationID))
        CustomerDocuments(session: session, link: link).id(version)
      }
    })
  }

  @ViewBuilder private var filters: some View {
    NessieTabStrip(selection: Binding(get: { role }, set: { next in
      var params = session.route.params
      params["role"] = next
      session.open(financePath(CustomerAddress.root, params))
    }), tabs: ["business", "person"].map { NessieTab($0, customerCopy("roles." + $0)) })
    NessieSection {
      NessieNotice(customerCopy("searchHint"))
      NessieTextField(customerCopy("searchClients"), text: $search)
      NessieButton(cashCopy("search")) {
        reset()
        query = search.trimmingCharacters(in: .whitespacesAndNewlines)
      }.disabled(search.utf16.count > 200)
      if !query.isEmpty || role != "business" {
        NessieButton(financeCopy("operations.audit.clearFilters")) {
          reset()
          search = ""
          if role != "business" { session.open(withEntity(CustomerAddress.root)) }
        }
      }
    }
  }

  private func reset() {
    fence = .null
    cursors = []
    query = ""
    version += 1
  }

  private func title(_ row: CustomerRow) -> String { row.name.isEmpty ? customerCopy("unnamedClient") : row.name }

  private func withEntity(_ path: String) -> String {
    financePath(path, ["entityId": session.route.params["entityId"] ?? ""])
  }

  @ViewBuilder private func inventory(_ result: CustomerRead.Result, current: @escaping () -> Bool) -> some View {
    if result.rows.isEmpty {
      NessieEmptyState(customerCopy(query.isEmpty ? "empty" : "searchEmpty"))
    } else {
      NessieSection(customerCopy("roles." + role)) {
        ForEach(result.rows) { row in
          let facts = row.fields.map(\.value) + [customerCopy("nativeId") + " · " + row.id]
          NessieListRow(title(row), subtitle: facts.joined(separator: " · "), accessory: .chevron) {
            if current() { session.open(withEntity(row.link.financePath)) }
          }
        }
      }
    }
    NessiePager(page: cursors.count + 1, hasNext: !result.cursor.isEmpty, onPrevious: {
      if current() && !cursors.isEmpty { cursors.removeLast() }
    }, onNext: {
      if current() && !result.cursor.isEmpty { fence = result.source; cursors.append(result.cursor) }
    }).nessiePageMargin()
  }

  private func problem(_ result: CustomerRead.Result, current: @escaping () -> Bool,
                       refresh: @escaping () -> Void) -> some View {
    NessieSection {
      NessieNotice(customerCopy("states." + result.state), tone: .warning)
      if ["not_found", "invalid_route", "binding_changed"].contains(result.state) {
        NessieButton(customerCopy("chooseAgain")) { if current() { session.open(withEntity(CustomerAddress.root)) } }
      } else {
        NessieButton(financeSummaryCopy("retry")) {
          if ["invalid_cursor", "source_changed"].contains(result.state) { reset(); search = "" } else { refresh() }
        }
      }
      if result.configure {
        NessieButton(customerCopy("openSettings")) { if current() { session.open("/comms/crm-settings") } }
      }
    }
  }
}

private struct CustomerDocuments: View {
  let session: FinanceSession
  let link: CustomerLink

  var body: some View {
    FinanceRead(session: session, load: { try await FinanceBooks.read(session) }, content: { books, valid, refresh in
      NessieSection(financeSummaryCopy("records")) {
        if books.drafts != .null {
          NessieListRow(financeCopy("drafts.clientDrafts"), accessory: .chevron) {
            if valid() { session.open(books.entities.path(link.draftsPath)) }
          }
        }
        ForEach(["invoice", "credit", "settlement"], id: \.self) { kind in
          if books.allows(kind), let path = try? link.inventoryPath(kind + "s") {
            NessieListRow(financeSummaryCopy(kind + "s"), accessory: .chevron) {
              if valid() { session.open(books.entities.path(path)) }
            }
          }
        }
        if books.failed {
          NessieErrorState(financeSummaryCopy("state.unavailable"), retry: refresh)
        } else if books.context["admittedActions"].items.isEmpty || (!books.ledger.isEmpty && !books.canSummarize) {
          NessieNotice(financeSummaryCopy("state.denied"))
          NessieButton(financeCopy("access.title")) { if valid() { session.open("/admin/finance?section=access") } }
        } else if books.ledger.isEmpty { NessieNotice(financeSummaryCopy("state.noLedger")) }
      }
      if books.canSummarize {
        FinanceRead(session: session, load: {
          let schedule = books.allows("forecast") && books.allows("issuer")
          return try await FinanceTeamRead(session: session)
            .summary(link, ledgerId: books.ledger, canSchedule: schedule)
        }, content: { value, _, _ in FinanceBalances(value: value, team: false) }).id(books.context)
      }
    })
  }
}
