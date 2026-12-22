import NessieUI
import SwiftUI

func settlementCopy(_ key: String, _ fields: [String: String] = [:]) -> String {
  financeCopy("financeNativeSettlements." + key, fields)
}

func settlementFailure(_ error: Error) -> String {
  let prefix = "financeNativeSettlements.states."
  if let state = error as? DraftStateError { return prefix + (state.state == "history" ? "source" : state.state) }
  let status = (error as? ChatFailure)?.status
  return prefix + (status == 401 || status == 403 ? "authority" : "unavailable")
}

struct FinanceSettlements: View {
  let session: FinanceSession

  var body: some View {
    let load = { try await FinanceBooks.read(session) }
    FinanceRead(session: session, failureKey: settlementFailure, load: load) { books, current, refresh in
      NessieScreen(surface: .grouped, onRefresh: { await MainActor.run { refresh() } }, content: {
        if let route = SettlementAddress(path: session.route.path, query: session.route.params) {
          if !books.allows("settlement") {
            NessieNotice(settlementCopy(books.failed ? "states.unavailable" : "states.authority"))
          } else if books.ledger.isEmpty {
            InvoiceSetupLink(session: session, books: books, current: current)
          } else if let client = route.client, !FinanceTeamRead(session: session).selected(.reference(client)) {
            NessieNotice(settlementCopy("states.authority"))
          } else {
            SettlementWorkspace(session: session, books: books, current: current) { book, valid, journal in
              if let id = route.id {
                SettlementDetail(source: PaymentSource(book: book, id: id), journal: journal, current: valid)
              } else {
                SettlementInventory(book: book, route: route, journal: journal, current: valid)
              }
            }
          }
        } else { NessieNotice(documentCopy("states.invalidRoute")) }
      })
    }
  }
}

struct SettlementWorkspace<Content: View>: View {
  let session: FinanceSession
  let books: FinanceBooks
  let current: () -> Bool
  @ViewBuilder let content: (SettlementBook, @escaping () -> Bool, PaymentJournal) -> Content

  var body: some View {
    let load = { try await SettlementBook.read(session, books: books) }
    FinanceRead(session: session, failureKey: settlementFailure, load: load) { book, valid, _ in
      let active = { current() && valid() }
      PaymentDesk(book: book, current: active) { journal in
        content(book, active, journal)
      }.id(book.stamp)
    }.id(books.ledger)
  }
}

private struct SettlementInventory: View {
  let book: SettlementBook
  let route: SettlementAddress
  @ObservedObject var journal: PaymentJournal
  let current: () -> Bool
  @State private var choosing = false
  @State private var showingFilters = false
  private var session: FinanceSession { book.session }
  private var client: String? { session.route.params["client"] }

  var body: some View {
    if choosing {
      NessieButton(draftCopy("cancel")) { choosing = false }.nessiePageMargin()
      FinanceCustomers(session: session, choose: { row in
        if current(), let data = try? ChatValue.reference(row.link.reference).documentData(),
          let filter = String(data: data, encoding: .utf8) { open(filter) }
      })
    } else {
      NessieSection {
        if let fields = route.client {
          DraftCustomer(session: session, link: CustomerLink(reference: fields)) { row, _ in
            NessieValueRow(documentCopy("filters.economic_debtor"), value: row.name)
          }
        }
        NessieDisclosure(financeCopy("financeHelp.terms.filters"), isExpanded: $showingFilters) {
          NessieNotice(settlementCopy(book.admitted.isEmpty ? "readOnlyIntro" : "inventoryIntro"))
          if route.client != nil {
            NessieNotice(settlementCopy("filtered"))
            NessieButton(financeCopy("operations.audit.clearFilters")) { open(nil) }
          }
          NessieButton(customerCopy("chooseAgain")) { if current() { choosing = true } }
        }
      }
      if book.admitted.isEmpty { NessieNotice(settlementCopy("states.effectsUnavailable")).nessiePageMargin() }
      PaymentAction(order: PaymentOrder(book: book, action: .record), journal: journal, current: current)
      let load = { try await book.inventory(route) }
      FinanceRead(session: session, failureKey: settlementFailure, load: load) { data, valid, reload in
        NessieButton(settlementCopy("refresh")) {
          guard current() && valid() else { return }
          if route.bounds.isEmpty { reload() } else { open(client) }
        }.nessiePageMargin()
        PaymentProposals(book: book, route: route, current: { current() && valid() }, refresh: {
          if route.bounds.isEmpty { reload() } else { open(client) }
        })
        rows(data, valid: valid)
      }
    }
  }

  private func open(_ filter: String?, _ page: [String] = [], _ bounds: [String: String] = [:]) {
    guard current(), let query = SettlementAddress.filters(client: filter, page: page, point: bounds) else { return }
    session.open(book.books.entities.path(financePath(SettlementAddress.root, query)))
  }

  @ViewBuilder private func rows(_ data: ChatValue, valid: @escaping () -> Bool) -> some View {
    let payments = data["settlements"].items.map { $0["value"] }
    NessieSection(settlementCopy("title")) {
      if payments.isEmpty { NessieEmptyState(settlementCopy("empty")) }
      ForEach(payments, id: \.id) { value in
        let title = value["evidence"]["reference"].text + " · " + financeAmount(value["money"])
        let detail = financeDate(value["receivedDate"].text) + " · " + value["payer"]["description"].text
        NessieListRow(title, subtitle: detail, accessory: .chevron) {
          if current() && valid() { session.open(book.books.entities.path(SettlementAddress.root + "/" + value.id)) }
        }
        SettlementDebtor(book: book, value: value, current: { current() && valid() })
      }
      NessieNotice(settlementCopy(data["pageCoverage"].text == "page" ? "pageCoverage" : "coverage"))
    }
    let trail = route.trail
    let point = issuedBounds(data["snapshot"])
    let next = data["nextCursor"].text
    if !trail.isEmpty || !next.isEmpty {
      NessiePager(page: trail.count + 1, hasNext: !next.isEmpty && trail.count < 256, onPrevious: {
        if valid() { open(client, Array(trail.dropLast()), point) }
      }, onNext: {
        if valid() && !next.isEmpty { open(client, trail + [next], point) }
      }).nessiePageMargin()
    }
  }
}

struct SettlementDebtor: View {
  let book: SettlementBook
  let value: ChatValue
  let current: () -> Bool

  var body: some View {
    if let link = book.client(value["economicDebtor"]) {
      NessieListRow(settlementCopy("openDebtor"), subtitle: link.reference["nativeRecordId"], accessory: .chevron) {
        if current() { book.session.open(book.books.entities.path(link.financePath)) }
      }
    }
  }
}
