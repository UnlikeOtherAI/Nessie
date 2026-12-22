import NessieUI
import SwiftUI

struct LedgerHistory: View {
  let scope: LedgerScope
  @State private var expanded = false
  @State private var account = ""
  @State private var from = ""
  @State private var until = ""

  var body: some View {
    if scope.canPost {
      NessieButton(ledgerCopy("newJournal"), fullWidth: true) { scope.open("/journals/new") }.nessiePageMargin()
    }
    filters
    FinanceRead(session: scope.session, load: load) { page, valid, _ in
      let rows = page["rows"].items
      if rows.isEmpty { NessieNotice(ledgerCopy("noHistory")).nessiePageMargin() }
      NessieSection {
        ForEach(rows, id: \.id) { row in
          let label = ledgerEvent(row)
          let detail = ledgerSubtitle(row)
          if ["post", "reverse"].contains(row["action"].text) {
            NessieListRow(label, subtitle: detail, accessory: .chevron) {
              if valid() { scope.journal(row.id, params: scope.params) }
            }
          } else {
            NessieListRow(label, subtitle: detail)
          }
        }
      }
      if scope.params["before"] != nil || page["next"] != .null {
        NessieSection {
          if scope.params["before"] != nil {
            NessieListRow(ledgerCopy("newest"), accessory: .chevron) {
              if valid() { move(page, cursor: "") }
            }
          }
          if page["next"] != .null {
            NessieListRow(ledgerCopy("older"), accessory: .chevron) {
              if valid() { move(page, cursor: page["next"].text) }
            }
          }
        }
      }
    }
  }

  private var filters: some View {
    let params = scope.params
    let name = params["accountId"].map { id in
      scope.accounts.first { $0.id == id }.map(ledgerName) ?? cashCopy("account")
    }
    let detail = financeFilterDetail(name, financeFilterPeriod(params["from"], params["until"]))
    return NessieDisclosure(financeCopy("financeHelp.terms.filters"), detail: detail, isExpanded: $expanded) {
      NessieFormField(cashCopy("account")) {
        let choices = scope.accounts.map { NessieOption($0.id, ledgerName($0)) }
        NessieSelect(ledgerCopy("choose"), selection: $account,
                     options: [NessieOption("", reportCopy("allEntries"))] + choices)
      }
      FinanceDayInput(label: cashCopy("from"), value: $from, required: false)
      FinanceDayInput(label: cashCopy("to"), value: $until, required: false)
      NessieButton(reportCopy("apply"), fullWidth: true) {
        scope.open("/history", params: ["accountId": account, "from": from, "until": until,
                                         "throughSequence": scope.params["throughSequence"] ?? ""])
      }.disabled(!until.isEmpty && from > until)
      NessieButton(financeCopy("operations.audit.clearFilters")) { scope.open("/history") }
    }.nessiePageMargin().onAppear {
      account = scope.params["accountId"] ?? ""
      from = scope.params["from"] ?? ""
      until = scope.params["until"] ?? ""
    }
  }

  private func move(_ page: ChatValue, cursor: String) {
    var fields = scope.params
    fields["throughSequence"] = page["throughSequence"].text
    fields["before"] = cursor
    scope.open("/history", params: fields)
  }

  private func load() async throws -> ChatValue {
    let path = financePath("general-ledger/history", scope.params.filter { $0.key != "entityId" })
    let data = try await scope.session.scoped(path)
    let pin = data["throughSequence"].text
    guard LedgerAddress.sequence(pin), (scope.params["throughSequence"] ?? pin) == pin,
      data["next"] == .null || LedgerAddress.sequence(data["next"].text),
      case .array(let rows) = data["rows"], rows.count <= 50,
      rows.allSatisfy({ UUID(uuidString: $0.id) != nil && LedgerAddress.sequence($0["sequence"].text) })
    else { throw URLError(.badServerResponse) }
    return data
  }
}

func ledgerEvent(_ row: ChatValue) -> String {
  let kind = row["journalKind"].text
  let action = kind.isEmpty ? row["action"].text : kind
  return "#" + row["sequence"].text + " · " + ledgerCopy(action)
}

func ledgerCoverage(_ record: ChatValue) -> String {
  ledgerCopy("closeCoverage", ["count": String(record["pending"].count),
                               "from": record["from"].text, "until": record["until"].text])
}

func ledgerSubtitle(_ row: ChatValue) -> String {
  [row["date"].text, row["memo"].text, row["account"] == .null ? "" : ledgerName(row["account"]),
   row["closeCoverage"] == .null ? "" : ledgerCoverage(row["closeCoverage"]), row["actorId"].text,
   row["recordedAt"].text].filter { !$0.isEmpty }.joined(separator: " · ")
}

struct LedgerJournal: View {
  let scope: LedgerScope
  let id: String
  @State private var reverse = false
  @State private var date = ""
  @State private var reason = ""

  var body: some View {
    FinanceRead(session: scope.session, load: load) { page, valid, _ in
      let row = page["journal"]
      NessieSection(ledgerEvent(row)) {
        NessieValueRow(ledgerCopy("effectiveDate"), value: row["date"].text)
        NessieValueRow(ledgerCopy("memo"), value: row["memo"].text)
        NessieValueRow(ledgerCopy("recorded"), value: row["recordedAt"].text)
        NessieValueRow(ledgerCopy("actor"), value: row["actorId"].text)
        if row["priorPeriodSource"] != .null {
          NessieValueRow(ledgerCopy("sourceDate"), value: row["priorPeriodSource"]["sourceDate"].text)
          NessieValueRow(ledgerCopy("priorPeriodReason"), value: row["priorPeriodSource"]["reason"].text)
        }
      }
      LedgerLines(lines: row["lines"].items, money: page, sources: row["sources"].items)
      let original = row["reversesId"].text
      let related = original.isEmpty ? row["reversedById"].text : original
      if !related.isEmpty {
        NessieSection {
          NessieListRow(ledgerCopy(original.isEmpty ? "viewReversal" : "originalJournal"), accessory: .chevron) {
            if valid() { scope.journal(related, params: scope.params) }
          }
        }
      } else if scope.params["throughSequence"] == nil && scope.write {
        reversal(valid)
      }
    }
  }

  private func reversal(_ valid: @escaping () -> Bool) -> some View {
    NessieDisclosure(ledgerCopy("reverseJournal"), isExpanded: $reverse) {
      NessieNotice(ledgerCopy("reverseHelp"))
      FinanceDayInput(label: ledgerCopy("effectiveDate"), value: $date, required: true)
      LedgerInput(key: "reason", text: $reason)
      let eligible = date >= scope.book["opensOn"].text && date > scope.book["closedThrough"].text
      let command = ledgerText(reason).map { ["action": "reverse", "journalId": id, "date": date, "memo": $0] }
      LedgerSave(scope: scope, label: "reverseJournal", command: eligible ? command : nil, valid: valid)
    }.nessiePageMargin()
  }

  private func load() async throws -> ChatValue {
    let path = financePath("general-ledger/journals/" + id, ["throughSequence": scope.params["throughSequence"] ?? ""])
    let data = try await scope.session.scoped(path)
    let journal = data["journal"]
    guard journal.id == id, data["currency"] == scope.book["currency"], case .array(let lines) = journal["lines"],
      (2...100).contains(lines.count), lines.allSatisfy({ $0["accountId"].text == $0["account"].id }),
      case .array = journal["sources"] else { throw URLError(.badServerResponse) }
    return data
  }
}

struct LedgerLines: View {
  let lines: [ChatValue]
  let money: ChatValue
  let sources: [ChatValue]

  var body: some View {
    if !lines.isEmpty {
      NessieSection {
        ForEach(lines.indices, id: \.self) { index in
          let line = lines[index]
          let label = ledgerCopy(line["side"].text) + " · " + ledgerName(line["account"])
          NessieValueRow(label, value: financeAmount(money, amount: line["amount"].text))
        }
      }
    }
    if !sources.isEmpty {
      NessieSection(ledgerCopy("sources")) {
        ForEach(sources.indices, id: \.self) { index in
          let source = sources[index]
          NessieValueRow(ledgerCopy(source["kind"].text), value: source.id)
        }
      }
    }
  }
}
