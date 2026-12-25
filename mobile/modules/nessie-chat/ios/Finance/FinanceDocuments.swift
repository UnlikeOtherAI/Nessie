import NessieUI
import SwiftUI

func documentCopy(_ key: String, _ fields: [String: String] = [:]) -> String {
  financeCopy("financeNativeDocuments." + key, fields)
}

func issuedFailure(_ error: Error) -> String {
  let prefix = "financeNativeDocuments.states."
  if let issue = error as? DraftStateError { return prefix + issue.state }
  guard let failure = error as? ChatFailure else { return prefix + "unavailable" }
  if failure.status == 401 || failure.status == 403 { return prefix + "denied" }
  if failure.status == 404 { return prefix + "notFound" }
  switch failure.code {
  case "FINANCE_NATIVE_READ_LIMIT_EXCEEDED": return prefix + "limit"
  case "FINANCE_NATIVE_READ_INVALID_HISTORY": return prefix + "history"
  case "FINANCE_NATIVE_READ_INVALID_REQUEST", "FINANCE_NATIVE_READ_INVALID_CURSOR",
       "FINANCE_NATIVE_READ_INVALID_BOUNDARY": return prefix + "invalidRoute"
  default: return prefix + "unavailable"
  }
}

struct FinanceDocuments: View {
  let session: FinanceSession
  private var address: IssuedAddress? { IssuedAddress(path: session.route.path, query: session.route.params) }

  var body: some View {
    let load = { try await FinanceBooks.read(session) }
    FinanceRead(session: session, load: load) { books, current, refresh in
      FinanceScreen(refresh: { refresh() }, content: {
        if let address {
          let read = IssuedRead(session: session, books: books, route: address)
          if !books.allows(address.kind) {
            NessieNotice(documentCopy(books.failed ? "states.unavailable" : "states.denied"))
          } else if let client = address.client, !FinanceTeamRead(session: session).selected(.reference(client)) {
            NessieNotice(documentCopy("states.invalidRoute"))
          } else {
            if address.id == nil && address.kind == "invoice" {
              InvoiceStages(session: session, entities: books.entities, selected: "issued", current: current)
              if books.drafts["actions"]["create"].yes {
                NewFinanceDraft(session: session, entities: books.entities, context: books.context,
                                filter: address.client.map { CustomerLink(reference: $0) }, current: current)
              }
            }
            if books.ledger.isEmpty {
              InvoiceSetupLink(session: session, books: books, current: current)
            } else if let id = address.id {
              let load = { try await read.detail(id) }
              FinanceRead(session: session, failureKey: issuedFailure, load: load) { data, valid, reload in
                IssuedDetail(read: read, data: data, current: { current() && valid() }, refresh: reload)
              }.id(books.ledger)
            } else {
              IssuedInventory(read: read, current: current).id(books.ledger)
            }
          }
        } else { NessieNotice(documentCopy("states.invalidRoute")) }
      })
    }
  }
}

struct DocumentCoverage: View {
  let point: ChatValue

  private func time(_ key: String) -> String {
    guard let date = workDate(point[key].text) else { return point[key].text }
    let format = DateFormatter()
    format.dateStyle = .medium
    format.timeStyle = .medium
    format.timeZone = TimeZone(secondsFromGMT: 0)
    return format.string(from: date)
  }

  var body: some View {
    NessieNotice(documentCopy("coverage.recorded"))
    NessieNotice(documentCopy("coverage.point", ["known": time("knownThrough"), "effective": time("effectiveThrough")]))
  }
}

private struct IssuedInventory: View {
  let read: IssuedRead
  let current: () -> Bool
  @State private var choosing = false
  @State private var showingFilters = false
  private var session: FinanceSession { read.session }
  private var books: FinanceBooks { read.books }
  private var route: IssuedAddress { read.route }
  private var preference: String { "finance-native-documents-" + route.kind }
  private var size: Int {
    let saved = UserDefaults.standard.integer(forKey: preference)
    return route.size ?? (IssuedAddress.sizes.contains(saved) ? saved : 25)
  }

  var body: some View {
    if choosing {
      NessieButton(draftCopy("cancel")) { choosing = false }.nessiePageMargin()
      FinanceCustomers(session: session, choose: { row in
        if current(), let data = try? ChatValue.reference(row.link.reference).documentData(),
          let filter = String(data: data, encoding: .utf8) {
          session.open(books.entities.path(base(filter, size)))
        }
      })
    } else {
      filters
      let load = { try await read.inventory(size: size) }
      FinanceRead(session: session, failureKey: issuedFailure, load: load) { page, valid, _ in
        rows(page, valid: valid)
      }
    }
  }

  private func base(_ client: String?, _ size: Int) -> String {
    var query = route.bounds
    query["client"] = client
    query["limit"] = String(size)
    return financePath(route.root, query)
  }

  private var selection: Binding<String> {
    Binding(get: { String(size) }, set: { raw in
      guard current(), let value = Int(raw), IssuedAddress.sizes.contains(value), value != size else { return }
      UserDefaults.standard.set(value, forKey: preference)
      session.open(books.entities.path(base(session.route.params["client"], value)))
    })
  }

  @ViewBuilder private var filters: some View {
    if route.kind == "credit" && route.client == nil {
      NessieButton(preparationCopy("inventory")) {
        if current() { session.open(books.entities.path(route.root + "/preparations")) }
      }.nessiePageMargin()
    }
    NessieSection {
      if let client = route.client {
        DraftCustomer(session: session, link: CustomerLink(reference: client)) { row, _ in
          NessieValueRow(documentCopy("filters.reviewed_association"), value: row.name)
        }
      }
      NessieDisclosure(financeCopy("financeHelp.terms.filters"), isExpanded: $showingFilters) {
        if route.client != nil {
          NessieButton(documentCopy("filters.clear")) {
            if current() { session.open(books.entities.path(base(nil, size))) }
          }
        } else { NessieNotice(documentCopy("filters.all")) }
        NessieButton(customerCopy("chooseAgain")) { if current() { choosing = true } }
        let title = financeCopy("common.pagination.itemsPerPage")
        NessieFormField(title) {
          NessieSelect(title, selection: selection, options: IssuedAddress.sizes.map {
            NessieOption(String($0), String($0))
          })
        }
      }
    }
  }

  @ViewBuilder private func rows(_ data: ChatValue, valid: @escaping () -> Bool) -> some View {
    let point = data["snapshot"]
    let rows = data["page"]["documents"].items
    let bounds = route.kind == "credit" && route.live ? [:] : issuedBounds(point)
    NessieSection(documentCopy(route.kind + ".inventory")) {
      DocumentCoverage(point: point)
      if rows.isEmpty { NessieEmptyState(documentCopy("empty." + (route.client == nil ? route.kind : "filtered"))) }
      ForEach(rows, id: \.id) { value in
        NessieListRow(value["number"].text, subtitle: issuedSubtitle(value), accessory: .chevron) {
          if current() && valid() {
            session.open(books.entities.path(financePath(route.root + "/" + value.id, bounds)))
          }
        }
      }
      NessieNotice(documentCopy("coverage.page"))
    }
    let next = data["nextCursor"].text
    let paging = route.cursor
    if !paging.stack.isEmpty || !next.isEmpty {
      let start = base(session.route.params["client"], size)
      NessiePager(page: paging.stack.count + 1, hasNext: !next.isEmpty, onPrevious: {
        if current() && valid() { session.open(books.entities.path(paging.address(start, to: nil))) }
      }, onNext: {
        if current() && valid() && !next.isEmpty { session.open(books.entities.path(paging.address(start, to: next))) }
      }).nessiePageMargin()
    }
  }
}

func issuedBounds(_ point: ChatValue) -> [String: String] {
  Dictionary(uniqueKeysWithValues: IssuedAddress.boundaryKeys.map { ($0, point[$0].text) })
}

func issuedSubtitle(_ value: ChatValue) -> String {
  let name = value.atField("content.billTo.commercial.legalName.value").text
  let calc = value["calculation"]
  let gross = financeAmount(calc, amount: calc["grossAmount"].text)
  return [name.isEmpty ? documentCopy("missingName") : name, financeDate(value["issueDate"].text), gross]
    .joined(separator: " · ")
}
