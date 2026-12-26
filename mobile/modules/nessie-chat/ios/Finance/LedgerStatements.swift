import NessieUI
import SwiftUI

struct LedgerStatements: View {
  let session: FinanceSession
  let report: ReportAddress
  private var account: String? { report.params["account"] }
  private var page: Int { Int(report.params["activityPage"] ?? "1") ?? 1 }
  private var mode: String { report.params["mode"] ?? "closing" }
  private var base: String { "general-ledger/reports" }

  var body: some View {
    FinanceRead(session: session, load: load) { data, current, _ in
      let open: (String) -> Void = { if current() { session.open($0) } }
      NessieNotice(statementCopy("coverage")).nessiePageMargin()
      if data == .null {
        NessieNotice(statementCopy("noBook")).nessiePageMargin()
        NessieSection {
          NessieListRow(statementCopy("ledger"), accessory: .chevron) { open(LedgerAddress.root) }
        }
      } else {
        let sequence = data["throughSequence"].text
        NessieNotice(statementCopy("position", ["sequence": sequence, "currency": data["currency"].text]))
          .nessiePageMargin()
        if let account {
          activity(data, account: account, open: open)
        } else {
          statements(data, open: open)
          controls(data, current: current, open: open)
        }
      }
    }
  }

  private func load() async throws -> ChatValue {
    let data: ChatValue
    if let account {
      var fields = report.period
      fields["mode"] = mode
      fields["page"] = String(page)
      data = try await session.scoped(financePath(base + "/accounts/" + account, fields))
      guard data["account"].id == account, data["mode"].text == mode, data["page"].count == page,
        case .array(let entries) = data["entries"],
        entries.allSatisfy({ UUID(uuidString: $0["journalId"].text) != nil })
      else { throw URLError(.badServerResponse) }
    } else {
      let path = financePath("/api/v1/finance/" + base, report.period)
      let response = try await session.api.get(session.booked(path))
      guard case .object(let body) = response, let result = body["statement"]
      else { throw URLError(.badServerResponse) }
      if result == .null { return .null }
      data = result
      guard data["version"].count == 1, data["coverage"].text == "posted_journals",
        case .array(let accounts) = data["accounts"], accounts.allSatisfy({ UUID(uuidString: $0.id) != nil })
      else { throw URLError(.badServerResponse) }
    }
    guard data["teamId"].text == session.api.teamID, data["organizationId"].text == session.api.organizationID,
      UUID(uuidString: data["bookId"].text) != nil, LedgerAddress.sequence(data["throughSequence"].text),
      report.period.allSatisfy({ data[$0.key].text == $0.value }) else { throw URLError(.badServerResponse) }
    return data
  }

  private func pinned(_ data: ChatValue) -> [String: String] {
    ["from": report.since, "until": report.until, "bookId": data["bookId"].text,
     "throughSequence": data["throughSequence"].text]
  }

  @ViewBuilder private func controls(_ data: ChatValue, current: @escaping () -> Bool,
                                     open: @escaping (String) -> Void) -> some View {
    let fields = pinned(data)
    let sequence = data["throughSequence"].text
    NessieSection {
      if report.params["bookId"] == nil {
        NessieListRow(statementCopy("pin"), accessory: .chevron) {
          open(report.link(fields.merging(["statement": report.kind]) { $1 }))
        }
      }
      NessieListRow(statementCopy("sources"), accessory: .chevron) {
        open(financePath(LedgerAddress.root + "/sources", fields.filter { $0.key != "bookId" }))
      }
    }
    ForEach(["csv", "json"], id: \.self) { format in
      let title = statementCopy("download", ["format": reportCopy(format)])
      let name = "accounting-statements-\(report.since)--\(report.until)-seq-\(sequence).\(format)"
      FinanceDownload(session: session, title: title, name: name,
                      path: financePath(base + "/exports/" + format, fields), current: current)
    }
  }

  private var activityMode: String {
    switch report.kind {
    case "profit_and_loss": return "period"
    case "earnings": return "prior"
    default: return "closing"
    }
  }

  private func visible(_ row: ChatValue) -> Bool {
    let nominal = ["income", "expense"].contains(row["kind"].text)
    return report.kind == "trial_balance" || (report.kind == "balance_sheet" ? !nominal : nominal)
  }

  private func subtitle(_ row: ChatValue, data: ChatValue) -> String {
    if report.kind == "trial_balance" {
      let debit = statementCopy("debit") + " " + financeAmount(data, amount: row["closingDebit"].text)
      return debit + " · " + statementCopy("credit") + " " + financeAmount(data, amount: row["closingCredit"].text)
    }
    return statementCopy(row["kind"].text) + " · " + financeAmount(data, amount: row[activityMode + "Amount"].text)
  }

  @ViewBuilder private func statements(_ data: ChatValue, open: @escaping (String) -> Void) -> some View {
    NessieTabStrip(selection: Binding(get: { report.kind }, set: { kind in
      var fields = report.period
      fields["statement"] = kind
      open(report.link(fields))
    }), tabs: ReportAddress.kinds.map { NessieTab($0, statementCopy($0)) })
    NessieSection(statementCopy(report.kind)) {
      ForEach(data["accounts"].items.filter(visible), id: \.id) { row in
        NessieListRow(ledgerName(row), subtitle: subtitle(row, data: data), accessory: .chevron) {
          var fields = pinned(data)
          fields["statement"] = report.kind
          fields["account"] = row.id
          fields["mode"] = activityMode
          open(report.link(fields))
        }
      }
    }
    NessieSection(statementCopy("total")) {
      let totals = totals(data)
      ForEach(totals.indices, id: \.self) { index in
        NessieValueRow(statementCopy(totals[index].0), value: financeAmount(data, amount: totals[index].1.text))
      }
    }
  }

  private func totals(_ data: ChatValue) -> [(String, ChatValue)] {
    let sheet = data["balanceSheet"]
    switch report.kind {
    case "trial_balance": return ["debit", "credit"].map { ($0, data["trialBalance"][$0]) }
    case "profit_and_loss": return ["income", "expense", "net"].map { ($0, data["profitAndLoss"][$0]) }
    case "earnings": return [("net", sheet["priorEarnings"])]
    default:
      return [("asset", sheet["assets"]), ("liability", sheet["liabilities"]), ("equity", sheet["equity"]),
              ("prior_earnings", sheet["priorEarnings"]), ("period_earnings", sheet["periodEarnings"]),
              ("liabilities_and_equity", sheet["liabilitiesAndEquity"])]
    }
  }

  @ViewBuilder private func activity(_ data: ChatValue, account: String,
                                     open: @escaping (String) -> Void) -> some View {
    let period = statementCopy("activityPeriod." + mode, report.period)
    NessieSection(ledgerName(data["account"])) {
      NessieValueRow(period, value: financeAmount(data, amount: data["account"][mode + "Amount"].text))
      NessieListRow(statementCopy("back"), accessory: .chevron) {
        open(report.link(report.period.merging(["statement": report.kind]) { $1 }))
      }
    }
    NessieSection {
      if data["entries"].items.isEmpty { NessieNotice(reportCopy("noActivity")) }
      ForEach(data["entries"].items, id: \.id) { row in
        let detail = row["date"].text + " · " + statementCopy(row["side"].text)
        let reversal = row["reversesId"] == .null ? "" : " · " + cashCopy("kind.reversal")
        NessieListRow(row["memo"].text + reversal,
                      subtitle: detail + " " + financeAmount(data, amount: row["amount"].text), accessory: .chevron) {
          var fields = report.period
          fields["bookId"] = nil
          fields["accountId"] = account
          open(financePath(LedgerAddress.root + "/journals/" + row["journalId"].text, fields))
        }
      }
    }
    let jump: (Int) -> Void = { next in
      var fields = report.params
      fields["activityPage"] = String(next)
      open(report.link(fields))
    }
    NessiePager(page: page, hasNext: data["hasNext"].yes,
                onPrevious: { jump(page - 1) }, onNext: { jump(page + 1) }).nessiePageMargin()
  }
}
