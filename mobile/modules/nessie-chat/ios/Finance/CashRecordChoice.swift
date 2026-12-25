import NessieUI
import SwiftUI

struct CashRecordChoice: View {
  let session: FinanceSession
  let field: String
  let area: String
  let selected: ChatValue?
  var required = false
  var exclude: String?
  var currency: String?
  let change: (ChatValue?) -> Void
  @State private var search = ""
  @State private var query = ""
  @State private var page = 1
  @State private var showing = false

  var body: some View {
    NessieFormField(cashCopy(field), isRequired: required) {
      FinanceRead(session: session, load: load) { data, valid, _ in
        let rows = data["rows"].items.filter(allowed)
        let options = choices(rows)
        NessieSelect(cashCopy("choose"), selection: Binding(
          get: { selected?.id ?? "" }, set: { id in
            if valid() { change(rows.first { $0.id == id }) }
          }
        ), options: options)
        if page > 1 || data["total"].count > page * 25 {
          NessiePager(page: page, hasNext: page * 25 < data["total"].count,
                      onPrevious: { if valid() { page -= 1; change(nil) } },
                      onNext: { if valid() { page += 1; change(nil) } })
        }
      }
      .id([area, search, String(page), exclude ?? "", currency ?? ""])
      NessieDisclosure(cashCopy("search"), detail: search.isEmpty ? nil : search, isExpanded: $showing) {
        NessieTextField(cashCopy("search"), text: $query)
        NessieButton(cashCopy("search"), fullWidth: true) {
          search = query.trimmingCharacters(in: .whitespacesAndNewlines)
          page = 1
          change(nil)
          showing = false
        }.disabled(query.utf16.count > 160)
      }
    }
  }

  private func load() async throws -> ChatValue {
    var fields = ["search": search]
    if area == "accounts" {
      fields["activeOnly"] = "true"
      fields["currency"] = currency
    }
    return try await session.cashPage(area, page: page, filters: fields)
  }

  private func allowed(_ row: ChatValue) -> Bool {
    guard row.id != exclude, !row["archived"].yes else { return false }
    guard area == "receipts" else { return true }
    guard row["payableBill"] == .null else { return false }
    if row["receiptStatus"] != .null { return row["receiptStatus"].text == "unposted" }
    return !row["matched"].yes && row["reversedById"] == .null
  }

  private func choices(_ rows: [ChatValue]) -> [NessieOption<String>] {
    var options = [NessieOption("", cashCopy(required ? "choose" : "none"))]
    if let selected, !rows.contains(where: { $0.id == selected.id }) {
      options.append(NessieOption(selected.id, selected["title"].text))
    }
    for row in rows {
      let amount = row["amount"] == .null ? "" : financeAmount(row)
      let labels = [row["title"].text, financeDate(row["date"].text), amount]
      options.append(NessieOption(row.id, labels.filter { !$0.isEmpty }.joined(separator: " · ")))
    }
    return options
  }
}
