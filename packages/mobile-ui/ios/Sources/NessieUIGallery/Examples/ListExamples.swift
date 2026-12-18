import NessieUI
import SwiftUI

struct ExampleTicket: Identifiable, Hashable {
  let id: Int
  let title: String
  let owner: String
  let time: String
  let status: String
  let tone: NessieTone
  let unread: Bool
}

struct ExampleInvoice: Identifiable, Hashable {
  let id: Int
  let customer: String
  let reference: String
  let amount: String
  let status: String
  let tone: NessieTone
}

enum ExampleData {
  static let owners = ["Ana Novak", "Ben Okoro", "Chen Li", "Dana Petrova"]
  static let titles = [
    "Split the Brightwater invoice", "Renewal reminder wording", "Onboard Northwind Trading",
    "Refund for order 7731", "Quarterly review deck", "Mailbox stopped syncing"
  ]

  /// Ten tickets a page, three pages in all.
  static func tickets(page: Int) -> [ExampleTicket] {
    (0..<10).map { index in
      let number = page * 10 + index
      return ExampleTicket(
        id: number, title: titles[number % titles.count], owner: owners[number % owners.count],
        time: number < 4 ? "09:\(40 - number)" : "\(number % 28 + 1) Dec",
        status: number % 4 == 0 ? "Waiting" : "Open", tone: number % 4 == 0 ? .warning : .info, unread: number < 3)
    }
  }

  static func invoices(page: Int) -> [ExampleInvoice] {
    (0..<8).map { index in
      let number = (page - 1) * 8 + index
      let paid = number % 3 == 1
      let pounds = (980 + number * 37).formatted(.number.locale(Locale(identifier: "en_GB")))
      return ExampleInvoice(
        id: number, customer: ["Brightwater Ltd", "Northwind Trading", "Kestrel & Co"][number % 3],
        reference: "INV-\(20_400 + number)", amount: "£\(pounds).00",
        status: paid ? "Paid" : number % 3 == 0 ? "Overdue" : "Sent",
        tone: paid ? .success : number % 3 == 0 ? .danger : .info)
    }
  }
}

/// A list that loads in pages. Copy this for any list of things a person opens.
///
/// Structure: `NessieScreen(scrolls: false)` holds a `NessieList`; search and filters are its first
/// rows; `NessieLoadMore` is its last row; `NessieLoadState` stands in for the list while the first
/// page loads or fails; the list decides what “nothing here” looks like. Pull to refresh reloads
/// the first page. The floating button is the one way to add.
struct ListExample: View {
  @State private var phase: NessieLoadPhase<[ExampleTicket]> = .loaded(ExampleData.tickets(page: 0))
  @State private var paging: NessiePagingState = .more
  @State private var page = 0
  @State private var query = ""
  @State private var filter = "open"
  @State private var toast: NessieToast?

  private func loadMore() {
    guard case .loaded(let tickets) = phase else { return }
    paging = .loading
    Task {
      try? await Task.sleep(nanoseconds: 600_000_000)
      page += 1
      phase = .loaded(tickets + ExampleData.tickets(page: page))
      paging = page >= 2 ? .finished : .more
    }
  }

  private func reload() async {
    try? await Task.sleep(nanoseconds: 600_000_000)
    page = 0
    phase = .loaded(ExampleData.tickets(page: 0))
    paging = .more
  }

  private func retry() {
    Task { await reload() }
  }

  private func matches(_ tickets: [ExampleTicket]) -> [ExampleTicket] {
    tickets.filter { ticket in
      (filter != "waiting" || ticket.status == "Waiting")
        && (query.isEmpty || ticket.title.localizedCaseInsensitiveContains(query))
    }
  }

  private func row(_ ticket: ExampleTicket) -> some View {
    NessieListRow(
      ticket.title, subtitle: ticket.owner, meta: ticket.time,
      leading: .avatar(NessieAvatar(name: ticket.owner)),
      accessory: ticket.status == "Waiting" ? .pill(ticket.status, tone: ticket.tone) : .none,
      isEmphasized: ticket.unread
    ) {}
    .nessieSwipeActions(
      leading: [NessieSwipeAction("Read", icon: .markRead) {}],
      trailing: [
        NessieSwipeAction("Archive", icon: .archive, tone: .neutral) {
          toast = NessieToast("Ticket archived", actionTitle: "Undo")
        }
      ])
  }

  var body: some View {
    NessieScreen(width: .full, scrolls: false) {
      NessieLoadState(phase, retry: retry) { tickets in
        let shown = matches(tickets)
        NessieList {
          NessieListSection {
            NessieSearchField(text: $query, placeholder: "Search tickets")
              .padding(.horizontal, NessieSpace.s16)
              .padding(.vertical, NessieSpace.s8)
              .listRowSeparator(.hidden)
            NessieChipStrip {
              NessieChip("Open", isSelected: filter == "open", count: tickets.count) { filter = "open" }
              NessieChip("Waiting", isSelected: filter == "waiting") { filter = "waiting" }
            }
            .padding(.bottom, NessieSpace.s8)
          }
          NessieListSection {
            if shown.isEmpty {
              NessieEmptyState("Nothing matches", message: "Try another word or filter.", icon: .search)
            } else {
              ForEach(shown) { ticket in row(ticket) }
              NessieLoadMore(paging, action: loadMore).listRowSeparator(.hidden)
            }
          }
        }
        .refreshable { await reload() }
      }
    }
    .overlay(alignment: .bottomTrailing) {
      NessieFAB(.plus, label: "New ticket") {}.padding(NessieSpace.s16)
    }
    .nessieToast($toast)
    .nessieTopBar("Tickets", actions: [NessieBarAction(.filter, label: "Filter") {}])
  }
}

/// Records read one page at a time. Copy this where a web page shows a table.
///
/// Structure: a `NessieScreen` that scrolls; a `NessiePageHeader`; one plain `NessieSection` of
/// `NessieDataRow`s, each a table row turned on its side; a `NessiePager` under it. Changing page
/// replaces the rows and keeps the header where it is.
struct TableExample: View {
  @State private var page = 2
  @State private var status = "all"
  private let pageCount = 7

  var body: some View {
    NessieScreen(width: .full) {
      NessiePageHeader("Invoices", subtitle: "54 sent this year")
      NessieSegmentedControl(
        "Status", selection: $status,
        options: [NessieOption("all", "All"), NessieOption("unpaid", "Unpaid"), NessieOption("paid", "Paid")]
      )
      .nessiePageMargin()
      NessieSection(style: .plain) {
        ForEach(ExampleData.invoices(page: page)) { invoice in
          NessieDataRow(
            invoice.customer, subtitle: invoice.reference, amount: invoice.amount, status: invoice.status,
            statusTone: invoice.tone
          ) {}
        }
      }
      NessiePager(
        page: page, pageCount: pageCount, hasNext: page < pageCount, onPrevious: { page -= 1 },
        onNext: { page += 1 }
      )
      .nessiePageMargin()
    }
    .nessieTopBar("Finance", actions: [NessieBarAction(.download, label: "Export") {}])
  }
}
