import NessieUI
import SwiftUI

struct BankLine: View {
  let scope: BankScope
  @State private var decision: BankMatch?
  private var row: ChatValue { scope.row }
  private var matched: [ChatValue] { row["matchedEntries"].items }

  var body: some View {
    NessieSection(row["title"].text) {
      NessieValueRow(cashCopy("reference"), value: row["reference"].text)
      NessieValueRow(cashCopy("account"), value: row["account"].text)
      NessieValueRow(financeDate(row["date"].text), value: financeAmount(row))
      let source = row["source"]
      if source != .null {
        let fields = ["row": String(source["row"].count), "date": financeDate(source["endDate"].text)]
        NessieListRow(bankCopy("fromStatement", fields), subtitle: source["filename"].text, accessory: .chevron) {
          scope.statement(source["statementId"].text)
        }
      }
      ForEach(matched, id: \.id) { entry in
        let text = financeAmount(row, amount: entry["amount"].text)
        NessieListRow(entry["description"].text, subtitle: financeDate(entry["date"].text) + " · " + text,
                      accessory: .chevron) { scope.entry(entry.id) }
      }
      if row["locked"].yes { NessieNotice(bankCopy("lockedLine")) }
    }
    if scope.write && !row["locked"].yes {
      if let decision { confirm(decision) } else if matched.isEmpty {
        BankCandidates(scope: scope) { decision = $0 }
      } else {
        NessieButton(cashCopy("action.unmatch"), fullWidth: true) { decision = BankMatch(line: row) }.nessiePageMargin()
      }
    }
    BankHistory(scope: scope)
  }

  private func confirm(_ value: BankMatch) -> some View {
    let title = value.previous.isEmpty
      ? (value.selected.count > 1 ? bankCopy("matchSelected") : cashCopy("action.match")) : cashCopy("action.unmatch")
    return NessieSection(title) {
      BankComparison(previous: value.previous, next: value.selected, currency: row["currency"].text)
      if Set(value.previous.map(\.id)) == Set(matched.map(\.id)) {
        CashSave(session: scope.session, title: title, command: value.command, current: scope.current) { _ in
          scope.refresh()
        }
      } else { NessieNotice(cashCopy("conflict"), tone: .warning) }
      NessieButton(financeCopy("cancel")) { decision = nil }
    }
  }
}

private struct BankCandidates: View {
  let scope: BankScope
  let review: (BankMatch) -> Void
  @State private var selected = [ChatValue]()
  @State private var combine = false
  @State private var query = ""
  @State private var search = ""
  @State private var page = 1

  var body: some View {
    NessieSection(bankCopy("candidates")) {
      NessieNotice(bankCopy(combine ? "combineHelp" : "candidateHelp"))
      NessieButton(bankCopy(combine ? "exactOnly" : "combine")) {
        combine.toggle()
        page = 1
        selected = []
      }
      NessieTextField(bankCopy("findTransaction"), text: $search)
      NessieButton(cashCopy("search")) {
        query = search
        page = 1
      }.disabled(search.utf16.count > 160)
      if combine {
        let match = BankMatch(line: scope.row, selected: selected)
        let total = financeAmount(scope.row, amount: NSDecimalNumber(decimal: match.total).stringValue)
        NessieNotice(bankCopy("selectedTotal", ["selected": total, "amount": financeAmount(scope.row)]))
        ForEach(selected, id: \.id) { entry in
          NessieSwitchRow(label(entry), isOn: Binding(get: { true }, set: { _ in remove(entry) }))
        }
        NessieButton(bankCopy("matchSelected")) { review(match) }.disabled(!match.ready)
      }
      FinanceRead(session: scope.session, load: load) { data, valid, _ in
        let rows = data["rows"].items
        if rows.isEmpty { NessieNotice(bankCopy("empty.candidates")) }
        ForEach(rows, id: \.id) { entry in
          if combine {
            if !selected.contains(where: { $0.id == entry.id }) {
              NessieButton(label(entry), fullWidth: true) {
                if valid() && selected.count < 20 { selected.append(entry) }
              }.disabled(selected.count >= 20)
            }
          } else {
            let match = BankMatch(line: scope.row, selected: [entry])
            NessieButton(bankCopy("selectMatch", ["name": label(entry)]), fullWidth: true) {
              if valid() { review(match) }
            }.disabled(!match.ready)
          }
        }
        NessiePager(page: page, hasNext: page * 25 < data["total"].count,
                    onPrevious: { page -= 1 }, onNext: { page += 1 })
      }.id([String(page), query, String(combine)])
      NessieListRow(bankCopy("viewTransactionList"), accessory: .chevron) {
        scope.open(CashPlanAddress.root + "transactions")
      }
    }.financeUnsaved(!selected.isEmpty)
  }

  private func remove(_ entry: ChatValue) { selected.removeAll { $0.id == entry.id } }

  private func label(_ row: ChatValue) -> String {
    [row["title"].text, row["reference"].text, financeDate(row["date"].text), financeAmount(row)]
      .filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private func load() async throws -> ChatValue {
    var filters = ["candidateFor": scope.row.id, "search": query]
    if combine { filters["candidateGroup"] = "true" }
    let data = try await scope.session.cashPage("reconciliation", page: page, filters: filters)
    guard data["reconcile"].yes, data["rows"].items.allSatisfy({
      $0["currency"] == scope.row["currency"] && $0["accountId"] == scope.row["accountId"]
    }) else { throw URLError(.badServerResponse) }
    return data
  }
}

struct BankComparison: View {
  let previous: [ChatValue]
  let next: [ChatValue]
  let currency: String
  /// Set where the web opens each transaction from the comparison.
  var open: ((String) -> Void)?

  var body: some View {
    side("before", previous)
    side("after", next)
  }

  @ViewBuilder private func side(_ key: String, _ entries: [ChatValue]) -> some View {
    let label = financeCopy("bankHistory." + key)
    if let open, !entries.isEmpty {
      NessieListRow(label)
      ForEach(entries, id: \.id) { row in
        FinanceLeaveRow(label: title(row), subtitle: detail(row)) { open(row.id) }
      }
    } else { NessieValueRow(label, value: list(entries)) }
  }

  private func title(_ row: ChatValue) -> String {
    row["description"] == .null ? row["title"].text : row["description"].text
  }

  private func detail(_ row: ChatValue) -> String {
    let money = ChatValue.object(["currency": .string(currency), "amount": row["amount"]])
    return financeDate(row["date"].text) + " · " + financeAmount(money)
  }

  private func list(_ entries: [ChatValue]) -> String {
    guard !entries.isEmpty else { return financeCopy("bankHistory.noMatch") }
    return entries.map { title($0) + " · " + detail($0) }.joined(separator: "\n")
  }
}

private struct BankHistory: View {
  let scope: BankScope
  @State private var page = 1

  var body: some View {
    let first = scope.row["matchHistory"]
    if first["total"].count >= 1 {
      NessieSection(financeCopy("bankHistory.title")) {
        if page == 1 { rows(first) } else {
          FinanceRead(session: scope.session, load: load) { data, _, _ in rows(data) }.id(page)
        }
        NessiePager(page: page, hasNext: page * 25 < first["total"].count,
                    onPrevious: { page -= 1 }, onNext: { page += 1 })
      }
    }
  }

  private func rows(_ history: ChatValue) -> some View {
    ForEach(history["rows"].items, id: \.self) { event in
      NessieListRow(financeInstant(event["at"].text))
      BankComparison(previous: event["previousEntries"].items, next: event["entries"].items,
                     currency: scope.row["currency"].text, open: { scope.entry($0) })
      NessieListRow(cashCopy("operationLookup"), accessory: .chevron) {
        scope.open(CashPlanAddress.root + "operations?key=" + event["key"].text)
      }
    }
  }

  private func load() async throws -> ChatValue {
    var fields = scope.route.filters
    fields["lineHistoryPage"] = String(page)
    let data = try await scope.session.cashPage("reconciliation", filters: fields)
    guard let line = data["rows"].items.first, line.id == scope.row.id else { throw URLError(.badServerResponse) }
    return line["matchHistory"]
  }
}
