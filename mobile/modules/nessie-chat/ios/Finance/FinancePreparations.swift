import NessieUI
import SwiftUI

func preparationCopy(_ key: String, _ fields: [String: String] = [:]) -> String {
  commercialCopy("preparation." + key, fields)
}

struct FinancePreparations: View {
  let session: FinanceSession
  private var address: PreparationAddress? {
    PreparationAddress(path: session.route.path, query: session.route.params)
  }

  var body: some View {
    let loadBooks = { try await FinanceBooks.read(session) }
    FinanceRead(session: session, load: loadBooks) { books, current, refresh in
      NessieScreen(surface: .grouped, onRefresh: { await MainActor.run { refresh() } }, content: {
        if let address {
          if !books.allows(address.kind) {
            NessieNotice(financeSummaryCopy(books.failed ? "state.unavailable" : "state.denied"))
          } else {
            if address.tab {
              InvoiceStages(session: session, entities: books.entities, selected: "prepared", current: current)
              if books.drafts["actions"]["create"].yes {
                NewFinanceDraft(session: session, entities: books.entities, context: books.context, current: current)
              }
            }
            if books.ledger.isEmpty {
              InvoiceSetupLink(session: session, books: books, current: current)
            } else if let id = address.id {
              let load = { try await NumberedDocument.read(session, ledger: books.ledger, kind: address.kind, id: id) }
              FinanceRead(session: session, load: load) { document, valid, reload in
                PreparationDetail(session: session, books: books, document: document,
                                  current: { current() && valid() }, refresh: reload)
                  .id(document.state["legalSequence"].text)
              }.id(books.ledger)
            } else {
              PreparationInventory(session: session, books: books, address: address, current: current).id(books.ledger)
            }
          }
        } else { NessieNotice(financeSummaryCopy("state.invalid")) }
      })
    }
  }
}

struct InvoiceSetupLink: View {
  let session: FinanceSession
  let books: FinanceBooks
  let current: () -> Bool

  var body: some View {
    NessieSection {
      NessieNotice(financeSummaryCopy("state.noLedger"))
      if books.allows("issuer", "admin") {
        NessieButton(financeSummaryCopy("issuer")) {
          if current() { session.open(books.entities.path("/admin/finance?section=issuer")) }
        }
      }
    }
  }
}

private struct PreparationInventory: View {
  let session: FinanceSession
  let books: FinanceBooks
  let address: PreparationAddress
  let current: () -> Bool
  @State private var showing = false

  var body: some View {
    if let id = address.origin.values.first {
      NessieSection {
        let label = address.kind == "invoice" ? draftCopy("title") : financeSummaryCopy("invoices")
        let path = address.kind == "invoice" ? DraftAddress.root : "/finance/live/invoices"
        NessieDisclosure(financeCopy("financeHelp.terms.filters"), detail: label, isExpanded: $showing) {
          NessieListRow(label, subtitle: id, accessory: .chevron) {
            if current() { session.open(books.entities.path(path + "/" + id)) }
          }
          NessieButton(financeCopy("operations.audit.clearFilters")) {
            if current() { session.open(books.entities.path(address.inventory)) }
          }
        }
      }
    }
    FinanceRead(session: session, load: load) { page, valid, _ in
      let items = page["preparations"].items
      if items.isEmpty {
        NessieEmptyState(preparationCopy("empty"))
      } else {
        NessieSection(preparationCopy("inventory")) {
          ForEach(items.indices, id: \.self) { index in
            let row = items[index]
            let status = preparationCopy("states." + row["state"].text)
            NessieListRow(row["number"].text, subtitle: status, accessory: .chevron) {
              if valid() && current() {
                session.open(books.entities.path(address.root + "/" + row["documentId"].text))
              }
            }
          }
        }
      }
      let next = page["nextCursor"].text
      if !next.isEmpty || !address.cursor.stack.isEmpty {
        NessiePager(page: address.cursor.stack.count + 1, hasNext: !next.isEmpty, onPrevious: {
          if valid() && current() { go(nil) }
        }, onNext: {
          if valid() && current() && !next.isEmpty { go(next) }
        }).nessiePageMargin()
      }
    }
  }

  private func go(_ token: String?) {
    let base = address.inventory + (address.origin.first.map { entry in
      (address.tab ? "&" : "?") + entry.key + "=" + entry.value
    } ?? "")
    session.open(books.entities.path(address.cursor.address(base, to: token)))
  }

  private func load() async throws -> ChatValue {
    var query = address.origin
    query["ledgerId"] = books.ledger
    query["kind"] = address.kind
    query["limit"] = "25"
    query["cursor"] = address.cursor.cursor
    if address.tab { query["state"] = "prepared" }
    let page = try await session.api.get(financePath("/api/v1/finance/native/preparations", query))
    guard session.active, case .array(let rows) = page["preparations"], rows.count <= 25,
      Set(rows.map { $0["documentId"].text }).count == rows.count,
      rows.allSatisfy({ UUID(uuidString: $0["documentId"].text) != nil && !$0["number"].text.isEmpty
        && ($0["state"].text == "prepared" || (!address.tab && $0["state"].text == "issued")) }),
      page["nextCursor"] == .null || (DocumentCursor.valid(page["nextCursor"].text)
        && !address.cursor.stack.contains(page["nextCursor"].text))
    else { throw URLError(.badServerResponse) }
    return page
  }
}
