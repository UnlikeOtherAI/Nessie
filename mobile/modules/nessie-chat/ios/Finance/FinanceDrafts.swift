import NessieUI
import SwiftUI

func draftCopy(_ key: String, _ fields: [String: String] = [:]) -> String {
  financeCopy("drafts." + key, fields)
}

struct FinanceDrafts: View {
  let session: FinanceSession
  @State private var choosing = false
  @State private var showingFilters = false
  private var params: [String: String] { session.route.params }
  private var invoices: Bool { params["tab"] == "drafts" }
  private var trail: [String] { params["trail"]?.components(separatedBy: ",") ?? [] }
  private var filter: CustomerLink? {
    guard params["authorityBindingId"] != nil else { return nil }
    var reference = params.filter { DraftAddress.filter.contains($0.key) }
    reference["provider"] = "deepcrm"
    reference["teamId"] = session.api.teamID
    reference["organizationId"] = session.api.organizationID
    return CustomerLink(reference: reference)
  }

  var body: some View {
    if let id = session.route.recordID {
      InvoiceDraftEditor(session: session, id: id)
    } else {
      let load = { try await FinanceBooks.read(session) }
      FinanceRead(session: session, load: load) { books, current, refresh in
        NessieScreen(surface: .grouped, onRefresh: { await MainActor.run { refresh() } }, content: {
          if books.drafts == .null {
            DraftProblem(state: books.failed ? "unavailable" : "denied", retry: refresh)
          } else if choosing {
            NessieButton(draftCopy("cancel")) { choosing = false }.nessiePageMargin()
            FinanceCustomers(session: session, choose: { row in
              if current() { session.open(books.entities.path(row.link.draftsPath)) }
            })
          } else {
            inventory(books, current: current)
          }
        })
      }
    }
  }

  @ViewBuilder private func inventory(_ books: FinanceBooks, current: @escaping () -> Bool) -> some View {
    let create = books.drafts["actions"]["create"].yes
    let path = books.entities.path
    if invoices && books.allows("invoice") {
      InvoiceStages(session: session, entities: books.entities, selected: "drafts", current: current)
    }
    if create {
      NewFinanceDraft(session: session, entities: books.entities, context: books.context, filter: filter,
                      title: invoices ? financeCopy("headerActions.newInvoice") : draftCopy("new"), current: current)
    }
    NessieSection {
      if let filter {
        DraftCustomer(session: session, link: filter) { row, _ in
          NessieNotice(draftCopy("clientFilterNamed", ["name": row.name]))
        }
      }
      NessieDisclosure(financeCopy("financeHelp.terms.filters"), isExpanded: $showingFilters) {
        NessieNotice(draftCopy("inventoryIntro"))
        if filter != nil {
          NessieNotice(draftCopy("savedNamesHint"))
          NessieButton(draftCopy("all")) { if current() { session.open(path(DraftAddress.root)) } }
        }
        NessieButton(customerCopy("chooseAgain")) { if current() { choosing = true } }
      }
    }
    let load = { try await read(books.entities) }
    FinanceRead(session: session, load: load) { page, valid, _ in
      rows(page, create: create, current: { current() && valid() }, path: path)
    }.id(books.entities.id)
  }

  @ViewBuilder private func rows(_ page: ChatValue, create: Bool, current: @escaping () -> Bool,
                                 path: @escaping (String) -> String) -> some View {
    let records = page["drafts"].items
    if records.isEmpty {
      NessieEmptyState(draftCopy(filter != nil ? "emptyFiltered" : create ? "empty" : "emptyReadOnly"))
    } else {
      NessieSection(draftCopy("title")) {
        ForEach(records, id: \.id) { row in
          let name = row["billTo"]["commercial"]["legalName"]["value"].text
          let date = financeDate(String(row["savedAt"].text.prefix(10)))
          NessieListRow(name.isEmpty ? draftCopy("unnamed") : name,
                        subtitle: draftCopy("intent") + " · " + date, accessory: .chevron) {
            if current() { session.open(path(DraftAddress.root + "/" + row.id)) }
          }
        }
      }
    }
    let next = page["nextAfterId"].text
    let stack = trail.isEmpty ? params["afterId"].map { [$0] } ?? [] : trail
    if !stack.isEmpty || !next.isEmpty {
      NessiePager(page: stack.count + 1, hasNext: !next.isEmpty, onPrevious: {
        if current() { go(Array(stack.dropLast())) }
      }, onNext: {
        if current() && !next.isEmpty { go(stack + [next]) }
      }).nessiePageMargin()
    }
  }

  private func read(_ entities: FinanceEntities) async throws -> ChatValue {
    var query = params.filter { !["trail", "entityId", "tab"].contains($0.key) }
    let limit = Int(params["limit"] ?? "") ?? 25
    query["limit"] = String(limit)
    let path = entities.path(financePath("drafts", query))
    let page = try await session.draftInventory(path, limit: limit)
    if let filter, !page["drafts"].items.allSatisfy({ $0["billTo"]["reference"] == .reference(filter.reference) }) {
      throw DraftStateError("invalidRoute")
    }
    return page
  }

  private func go(_ trail: [String]) {
    var query = params
    query["afterId"] = trail.last
    query["trail"] = trail.isEmpty ? nil : trail.joined(separator: ",")
    session.open(financePath(session.route.path, query))
  }
}

struct DraftProblem: View {
  let state: String
  let retry: () -> Void

  var body: some View {
    NessieErrorState(draftCopy("states." + state), layout: .inline, retry: retry)
  }
}

struct InvoiceStages: View {
  let session: FinanceSession
  let entities: FinanceEntities
  let selected: String
  let current: () -> Bool

  var body: some View {
    NessieTabStrip(selection: Binding(get: { selected }, set: { tab in
      if current() { session.open(entities.path("/finance/live/invoices?tab=" + tab)) }
    }), tabs: ["issued", "drafts", "prepared"].map { NessieTab($0, financeSummaryCopy("stages." + $0)) })
  }
}

struct DraftCustomer<Content: View>: View {
  let session: FinanceSession
  let link: CustomerLink
  var expectedRole: String?
  @ViewBuilder let content: (CustomerRow, @escaping () -> Bool) -> Content

  var body: some View {
    if let target = CustomerAddress(reference: link.reference) {
      let reader = CustomerRead(session: session, selection: .init(), target: target)
      FinanceRead(session: session, retireOnRenewal: true, load: reader.load) { result, current, refresh in
        if let row = result.rows.first, row.link.reference == link.reference,
          expectedRole == nil || row.data["role"].text == expectedRole {
          content(row, current)
        } else {
          let state = result.state.isEmpty ? "source_changed" : result.state
          NessieNotice(customerCopy("states." + state), tone: .warning)
          NessieNotice(draftCopy("retainedHint"))
          NessieButton(draftCopy("retry"), action: refresh)
        }
      }.id(link.financePath)
    } else { NessieNotice(customerCopy("states.invalid_route"), tone: .warning) }
  }
}

struct NewFinanceDraft: View {
  let session: FinanceSession
  let entities: FinanceEntities
  let context: ChatValue
  var filter: CustomerLink?
  var title = financeCopy("headerActions.newInvoice")
  let current: () -> Bool
  @State private var busy = false
  @State private var failed = false

  var body: some View {
    NessieButton(title, variant: .primary, fullWidth: true, isLoading: busy) {
      guard !busy, current() else { return }
      busy = true
      Task { await start() }
    }.nessiePageMargin()
    if failed { NessieErrorState(draftCopy("states.storage"), layout: .inline) }
  }

  @MainActor private func start() async {
    defer { busy = false }
    let id = UUID().uuidString.lowercased()
    let books = FinanceBooks(entities: entities, context: context, drafts: .null, failed: false)
    let workspace = DraftWorkspace(session: session, books: books, id: id)
    var draft = DraftBuffer()
    if let filter { draft.suggestion = .reference(filter.reference) }
    var currency = entities.rows.first(where: { $0.id == entities.id })?["currency"].text ?? ""
    let query = "/api/v1/finance/native/issuer?ledgerId=" + books.ledger
    if books.allows("issuer"), !books.ledger.isEmpty,
      let issuer = try? await session.api.get(entities.path(query)),
      FinanceTeamRead(session: session).selected(issuer["configuration"]["reference"]) {
      let code = issuer["configuration"]["defaultCurrencyCode"].text
      if financeCurrencies.contains(code) { currency = code }
      let appearance = issuer["appearance"]
      if case .number = appearance["defaultDueDays"] {
        let day = DateFormatter.financeDay
        day.timeZone = TimeZone(secondsFromGMT: 0)
        let now = Date()
        draft.content["issueDate"] = day.string(from: now)
        let seconds = Double(appearance["defaultDueDays"].count) * 86400
        draft.content["dueDate"] = day.string(from: now.addingTimeInterval(seconds))
      }
      draft.content["terms"] = appearance["defaultTerms"].text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    draft.content["currency"] = currency
    guard current() else { return }
    do {
      try await workspace.persist(draft)
      if current() { session.open(entities.path(DraftAddress.root + "/" + id)) }
    } catch { failed = true }
  }
}
