import NessieUI
import SwiftUI

struct PaymentDestination: View {
  let source: PaymentSource
  let data: ChatValue
  @ObservedObject var journal: PaymentJournal
  let current: () -> Bool
  @State private var selection = ChatValue.null

  var body: some View {
    let action = PaymentOperation.allocate
    if source.book.allows(action.rawValue) && source.book.books.allows("invoice") {
      if journal.available && selection != .null && selection["capacity"] == data["capacity"] {
        PaymentInvoices(source: source, data: selection, journal: journal, current: current)
        NessieButton(draftCopy("cancel")) { selection = .null }.disabled(journal.busy).nessiePageMargin()
      } else {
        NessieButton(action.title) { if current() { selection = data } }
          .disabled(!journal.available).nessiePageMargin()
      }
    }
  }
}

private struct PaymentInvoices: View {
  let source: PaymentSource
  let data: ChatValue
  @ObservedObject var journal: PaymentJournal
  let current: () -> Bool
  @State private var trail: [String] = []
  @State private var invoice = ""
  private var point: ChatValue { data["coverage"]["point"] }
  private var book: SettlementBook { source.book }
  private var anchor: ChatValue { data["compatibility"] }

  private var reader: IssuedRead? {
    var query = issuedBounds(point)
    if let cursor = trail.last {
      query["page"] = String(trail.count)
      query["cursor"] = cursor
      if trail.count > 1 { query["trail"] = trail.dropLast().joined(separator: ",") }
    }
    guard let bytes = try? anchor["economicDebtor"].documentData(),
      let filter = String(data: bytes, encoding: .utf8) else { return nil }
    query["client"] = filter
    guard let address = IssuedAddress(path: "/finance/live/invoices", query: query) else { return nil }
    return IssuedRead(session: book.session, books: book.books, route: address)
  }

  var body: some View {
    if let reader {
      let load = { try await reader.inventory(size: 25, economicDebtor: true) }
      FinanceRead(session: book.session, failureKey: settlementFailure, load: load) { page, valid, _ in
        let active = { current() && valid() }
        if page["snapshot"] == point {
          let rows = page["page"]["documents"].items.filter { value in
            value["calculation"]["currency"] == anchor["currency"]
              && value.atField("authority.issuer.issuerId") == anchor.atField("authority.issuer.issuerId")
          }
          choices(rows, next: page["nextCursor"].text, active: active)
          if let row = rows.first(where: { $0.id == invoice }) {
            destination(reader, row: row, active: active).id(row.id)
          }
        } else { NessieNotice(settlementCopy("states.source")) }
      }.id(trail)
    } else { NessieNotice(settlementCopy("states.source")) }
  }

  @ViewBuilder private func choices(_ rows: [ChatValue], next: String, active: @escaping () -> Bool) -> some View {
    NessieSection(settlementCopy("chooseInvoice")) {
      NessieNotice(settlementCopy("allocationChoice"))
      if rows.isEmpty { NessieEmptyState(settlementCopy("noInvoices")) }
      ForEach(rows, id: \.id) { row in
        NessieListRow(row["number"].text, subtitle: issuedSubtitle(row), accessory: .chevron) {
          if active() { invoice = row.id }
        }
      }
    }
    if !trail.isEmpty || !next.isEmpty {
      NessiePager(page: trail.count + 1, hasNext: !next.isEmpty && trail.count < 10000, onPrevious: {
        if active() && !trail.isEmpty { invoice = ""; trail.removeLast() }
      }, onNext: {
        if active() && !next.isEmpty { invoice = ""; trail.append(next) }
      }).nessiePageMargin()
    }
  }

  private func destination(_ reader: IssuedRead, row: ChatValue, active: @escaping () -> Bool) -> some View {
    let load = { try await reader.amounts(row, point: point) }
    return FinanceRead(session: book.session, failureKey: settlementFailure, load: load) { balance, valid, _ in
      NessieSection(row["number"].text) {
        NessieValueRow(settlementCopy("due"), value: financeAmount(balance["outstanding"]))
      }
      let order = PaymentOrder(book: book, action: .allocate, source: source, data: data,
                               invoice: row, balance: balance)
      PaymentForm(order: order, journal: journal, current: { active() && valid() })
    }
  }
}
