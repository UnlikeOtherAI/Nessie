import NessieUI
import SwiftUI

struct BankPicker: View {
  let session: FinanceSession
  let select: (String) -> Void
  let cancel: () -> Void
  @State private var country = ""
  @State private var text = ""
  @State private var query = ""
  @State private var page = 1

  var body: some View {
    NessieSection(connectionCopy("add")) {
      NessieNotice(connectionCopy("instructions"))
      if !country.isEmpty {
        NessieButton(connectionCopy("countries")) { choose("") }
        NessieNotice(country == "*" ? connectionCopy("allBanks") : name(country))
      }
      NessieTextField(connectionCopy("search"), text: $text)
      NessieButton(cashCopy("search")) {
        query = text.trimmingCharacters(in: .whitespacesAndNewlines)
        page = 1
      }.disabled(text.utf16.count > 100)
      NessieButton(financeCopy("cancel"), action: cancel)
    }
    FinanceRead(session: session, load: load) { data, valid, _ in
      let countries = regions(data)
      if country.isEmpty && page == 1 {
        NessieSection(connectionCopy("countries")) {
          if query.isEmpty {
            NessieListRow(connectionCopy("allBanks"), accessory: .chevron) { if valid() { choose("*") } }
          }
          ForEach(countries, id: \.self) { code in
            NessieListRow(name(code), accessory: .chevron) { if valid() { choose(code) } }
          }
        }
      }
      if !country.isEmpty || !query.isEmpty {
        let banks = data["banks"].items
        NessieSection(connectionCopy("bank")) {
          if banks.isEmpty && countries.isEmpty { NessieNotice(cashCopy("empty")) }
          ForEach(banks, id: \.id) { bank in
            let test = bank["test"].yes ? connectionCopy("testBank") : ""
            let region = bank["country"] == .null ? "" : name(bank["country"].text)
            let detail = [region, test].filter { !$0.isEmpty }.joined(separator: " · ")
            NessieListRow(bank["name"].text, subtitle: detail, accessory: .chevron) {
              if valid() { select(bank.id) }
            }
          }
        }
        NessiePager(page: page, hasNext: data["hasMore"].yes,
                    onPrevious: { page -= 1 }, onNext: { page += 1 }).nessiePageMargin()
      }
    }.id([country, query, String(page)])
  }

  private func choose(_ code: String) {
    country = code
    text = ""
    query = ""
    page = 1
  }

  private func name(_ code: String) -> String { chatLocale().localizedString(forRegionCode: code) ?? code }

  private func regions(_ data: ChatValue) -> [String] {
    guard country.isEmpty && page == 1 else { return [] }
    return data["countries"].items.map(\.text).filter { code in
      query.isEmpty || [code, name(code)].contains {
        $0.range(of: query, options: [.caseInsensitive, .diacriticInsensitive], locale: chatLocale()) != nil
      }
    }.sorted { name($0).localizedCompare(name($1)) == .orderedAscending }
  }

  private func load() async throws -> ChatValue {
    var fields = ["country": country == "*" ? "" : country, "search": query]
    if !country.isEmpty || !query.isEmpty { fields["page"] = String(page) }
    let data = try await session.scoped(financePath("bank-connections/directory", fields))
    guard case .array = data["countries"], case .array = data["banks"],
      data["banks"].items.allSatisfy({ (Int64($0.id) ?? 0) > 0 && !$0["name"].text.isEmpty })
    else { throw URLError(.badServerResponse) }
    return data
  }
}
