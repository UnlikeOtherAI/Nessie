import NessieUI
import SwiftUI

// Summarise the applied route, never edits still waiting for Search.
func financeFilterDetail(_ parts: String?...) -> String? {
  let text = parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
  return text.isEmpty ? nil : text
}

func financeFilterPeriod(_ from: String?, _ until: String?) -> String? {
  switch (from, until) {
  case let (start?, end?): return financeDate(start) + " – " + financeDate(end)
  case let (start?, nil): return cashCopy("from") + " " + financeDate(start)
  case let (nil, end?): return cashCopy("to") + " " + financeDate(end)
  default: return nil
  }
}

struct FinanceCashFilters: View {
  let session: FinanceSession
  let page: ChatValue
  let open: (String) -> Void
  @State private var showing = false
  @State private var values = [String: String]()
  private var route: FinanceRoute { session.route }

  var body: some View {
    let params = route.params
    let status = params["status"] ?? page["selectedReceiptStatus"].text
    let detail = financeFilterDetail(
      ["unposted", "posted", "voided"].contains(status) ? cashCopy(status) : nil,
      financeFilterPeriod(params["since"], params["until"]),
      params["categoryId"].map { _ in financeCopy("cashLabels.category") },
      params["tagId"].map { _ in financeCopy("cashLabels.tag") },
      params["schedule"].map { _ in financeCopy("menu.schedules") }, params["search"]
    )
    NessieDisclosure(financeCopy("financeHelp.terms.filters"), detail: detail, isExpanded: $showing) {
      NessieTextField(cashCopy("search"), text: field("search"))
      if route.cashArea == "receipts" {
        let options = ["unposted", "posted", "voided"].map { NessieOption($0, cashCopy($0)) }
        NessieFormField(cashCopy("status")) {
          NessieSelect(cashCopy("choose"), selection: field("status"),
                       options: [NessieOption("all", financeCopy("cashReports.allEntries"))] + options)
        }
      }
      if route.cashArea == "transactions" || route.recordID != nil || params["since"] != nil || params["until"] != nil {
        FinanceDayInput(label: cashCopy("from"), value: field("since"), required: false)
        FinanceDayInput(label: cashCopy("to"), value: field("until"), required: false)
      }
      if route.cashArea == "transactions" {
        if !page["scheduleName"].text.isEmpty { NessieNotice(page["scheduleName"].text) }
        FinanceRead(session: session, load: labels) { labels, _, _ in
          ForEach(["category", "tag"], id: \.self) { group in select(labels, group: group) }
        }
      }
      NessieButton(cashCopy("search"), fullWidth: true) { open(financePath(route.path, values)) }
        .disabled(!valid)
      NessieButton(financeCopy("operations.audit.clearFilters"), fullWidth: true) {
        open(financePath(route.path, route.clearedCashFilters))
      }
    }
    .nessiePageMargin()
    .onAppear {
      values = params.filter { $0.key != "page" }
      if route.cashArea == "receipts", params["status"] == nil {
        values["status"] = status.isEmpty ? "all" : status
      }
    }
  }

  private var valid: Bool {
    let from = values["since"] ?? ""
    let until = values["until"] ?? ""
    return (values["search"] ?? "").utf16.count <= 160 && (until.isEmpty || from <= until)
  }

  private func field(_ key: String) -> Binding<String> {
    Binding(get: { values[key] ?? "" }, set: { values[key] = $0 })
  }

  private func labels() async throws -> [ChatValue] {
    let data = try await session.scoped("cash/labels")
    guard case .array(let rows) = data["labels"], rows.allSatisfy({ UUID(uuidString: $0.id) != nil })
    else { throw URLError(.badServerResponse) }
    return rows
  }

  @ViewBuilder private func select(_ rows: [ChatValue], group: String) -> some View {
    let key = group + "Id"
    let choice = values[key] ?? ""
    let labels = rows.filter { $0["group"].text == group }
    if !labels.isEmpty || !choice.isEmpty {
      let all = financeCopy(group == "tag" ? "cashLabels.allTags" : "cashLabels.allCategories")
      let options = labelOptions(labels, all: all, choice: choice)
      NessieFormField(financeCopy("cashLabels." + group)) {
        NessieSelect(all, selection: field(key), options: options)
      }
    }
  }

  private func labelOptions(_ rows: [ChatValue], all: String, choice: String) -> [NessieOption<String>] {
    var options = [NessieOption("", all)]
    if !choice.isEmpty && !rows.contains(where: { $0.id == choice }) {
      options.append(NessieOption(choice, financeCopy("cashLabels.unavailableLabel")))
    }
    for row in rows {
      let kind = row["kind"].text
      let details = [row.label, kind.isEmpty ? "" : financeCopy("cashLabels." + kind),
                     row["archived"].yes ? cashCopy("archived") : ""]
      options.append(NessieOption(row.id, details.filter { !$0.isEmpty }.joined(separator: " · ")))
    }
    return options
  }
}

struct FinanceDayInput: View {
  let label: String
  @Binding var value: String
  let required: Bool

  var body: some View {
    let format = DateFormatter.financeDay
    NessieFormField(label, isRequired: required) {
      if value.isEmpty {
        NessieButton(cashCopy("choose"), fullWidth: true) { value = format.string(from: Date()) }
      } else {
        NessieDateField(label, selection: Binding(
          get: { format.date(from: value) ?? Date() },
          set: { value = format.string(from: $0) }
        ))
        if !required { NessieButton(cashCopy("none")) { value = "" } }
      }
    }
  }
}
