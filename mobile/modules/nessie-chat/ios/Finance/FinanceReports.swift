import NessieUI
import SwiftUI

func statementCopy(_ key: String, _ args: [String: String] = [:]) -> String {
  financeCopy("ledgerStatements." + key, args)
}

extension ReportAddress {
  func link(_ fields: [String: String], accounting showBooks: Bool? = nil) -> String {
    var query = fields
    query["entityId"] = params["entityId"]
    query["view"] = (showBooks ?? accounting) ? "accounting" : "cash"
    return financePath(Self.root, query)
  }
}

struct FinanceReports: View {
  let session: FinanceSession

  var body: some View {
    FinanceRead(session: session, load: load) { report, valid, refresh in
      NessieScreen(surface: .grouped, onRefresh: { await MainActor.run { refresh() } }, content: {
        workspace(report, valid: valid)
      })
    }
  }

  @ViewBuilder private func workspace(_ report: ReportAddress, valid: @escaping () -> Bool) -> some View {
      NessieTabStrip(selection: Binding(get: { report.accounting ? "accounting" : "cash" }, set: { view in
        if valid() { session.open(report.link([:], accounting: view == "accounting")) }
      }), tabs: [NessieTab("cash", statementCopy("cash")), NessieTab("accounting", statementCopy("title"))])
      ReportFilters(report: report) { if valid() { session.open($0) } }
      if report.since > report.until {
        NessieNotice(reportCopy("invalidPeriod")).nessiePageMargin()
      } else if report.accounting {
        LedgerStatements(session: session, report: report)
      } else {
        CashReport(session: session, report: report)
      }
  }

  private func load() async throws -> ReportAddress {
    let params = session.route.params
    let startKey = params["view"] == "accounting" ? "from" : "since"
    if let start = params[startKey], let until = params["until"],
      LedgerAddress.day(start), LedgerAddress.day(until) {
      return ReportAddress(route: session.route, through: until)
    }
    let through = try await session.scoped("cash/reports/overview")["through"].text
    guard LedgerAddress.day(through) else { throw URLError(.badServerResponse) }
    return ReportAddress(route: session.route, through: through)
  }
}

private struct ReportFilters: View {
  let report: ReportAddress
  let open: (String) -> Void
  @State private var expanded = false
  @State private var since = ""
  @State private var until = ""
  @State private var currency = ""
  @State private var source = ""
  @State private var flow = ""

  var body: some View {
    let params = report.params
    let detail = financeFilterDetail(
      financeFilterPeriod(report.since, report.until),
      params["currency"].map { reportCopy("reportingCurrency") + " " + $0 },
      params["sourceCurrency"].map { cashCopy("currency") + " " + $0 }, params["flow"].map(reportCopy)
    )
    NessieDisclosure(reportCopy("period"), detail: detail, isExpanded: $expanded) {
      FinanceDayInput(label: cashCopy("from"), value: $since, required: true)
      FinanceDayInput(label: cashCopy("to"), value: $until, required: true)
      if !report.accounting {
        let choices = financeCurrencies.map { NessieOption($0, $0) }
        let all = NessieOption("", reportCopy("allEntries"))
        pick(reportCopy("reportingCurrency"), $currency, [NessieOption("", reportCopy("originalCurrencies"))] + choices)
        pick(cashCopy("currency"), $source, [all] + choices)
        pick(reportCopy("flow"), $flow, [all] + ReportAddress.flows.map { NessieOption($0, reportCopy($0)) })
      }
      if since > until { NessieNotice(reportCopy("invalidPeriod")) }
      NessieButton(reportCopy("apply"), fullWidth: true) {
        var fields = [report.start: since, "until": until]
        if report.accounting {
          fields["statement"] = report.kind
        } else {
          fields["currency"] = currency
          fields["sourceCurrency"] = source
          fields["flow"] = flow
        }
        open(report.link(fields))
      }.disabled(since.isEmpty || since > until)
      NessieButton(financeCopy("operations.audit.clearFilters")) { open(report.link([:])) }
    }.nessiePageMargin().onAppear {
      since = report.since
      until = report.until
      currency = report.params["currency"] ?? ""
      source = report.params["sourceCurrency"] ?? ""
      flow = report.params["flow"] ?? ""
      expanded = since > until
    }
  }

  private func pick(_ title: String, _ value: Binding<String>, _ options: [NessieOption<String>]) -> some View {
    NessieFormField(title) { NessieSelect(title, selection: value, options: options) }
  }
}

private struct CashReport: View {
  let session: FinanceSession
  let report: ReportAddress
  @State private var saved = false

  var body: some View {
    FinanceRead(session: session, load: load) { data, current, refresh in
      let open: (String) -> Void = { if current() { session.open($0) } }
      let balances = data["balances"].items
      NessieSection(reportCopy("cashBalances")) {
        if balances.isEmpty { NessieNotice(reportCopy("noAccounts")) }
        ForEach(balances.indices, id: \.self) { index in
          let row = balances[index]
          NessieValueRow(row["currency"].text, value: financeAmount(row))
        }
      }
      NessieNotice(reportCopy("cashFlowHelp")).nessiePageMargin()
      let totals = data["totals"].items
      ForEach(totals.indices, id: \.self) { index in
        let row = totals[index]
        let currency = row["currency"].text
        NessieSection(reportCopy("cashFlow") + " · " + currency) {
          amounts(row)
          NessieListRow(reportCopy("sourceEntries"), accessory: .chevron) {
            var fields = report.period
            fields["sourceCurrency"] = currency
            open(report.link(fields))
          }
        }
      }
      if data["reporting"] != .null { converted(data, open: open) }
      sources(data, open: open)
      if data["canExport"].yes {
        exports(data, current: current, refresh: refresh)
      }
      NessieSection {
        NessieListRow(reportCopy("monthEnd"), accessory: .chevron) {
          open("/finance/live/month-end?month=" + String(report.until.prefix(7)))
        }
      }
    }
  }

  private func load() async throws -> ChatValue {
    var fields = report.period
    fields["page"] = String(session.route.page)
    fields["flow"] = report.params["flow"]
    fields["sourceCurrency"] = report.params["sourceCurrency"]
    let data = try await session.scoped(financePath("cash/reports", fields))
    guard data["page"].count == session.route.page,
      report.period.allSatisfy({ data["period"][$0.key].text == $0.value }),
      data["period"]["currency"].text == (fields["currency"] ?? ""),
      case .array(let rows) = data["sources"], rows.count <= 25,
      rows.allSatisfy({ UUID(uuidString: $0.id) != nil }),
      data["exports"].items.allSatisfy({ UUID(uuidString: $0.id) != nil }) else { throw URLError(.badServerResponse) }
    return data
  }

  @ViewBuilder private func amounts(_ row: ChatValue) -> some View {
    NessieValueRow(reportCopy("receipts"), value: financeAmount(row, amount: row["incoming"].text))
    NessieValueRow(reportCopy("payments"), value: financeAmount(row, amount: row["outgoing"].text))
    NessieValueRow(cashCopy("net"), value: financeAmount(row, amount: row["net"].text))
  }

  @ViewBuilder private func converted(_ data: ChatValue, open: @escaping (String) -> Void) -> some View {
    NessieSection(reportCopy("reportingCurrency")) {
      amounts(data["reporting"])
      NessieNotice(reportCopy("rateHelp"))
      if data["excludedMissingRate"].count >= 1 {
        NessieListRow(financeCopy("cashReports.missingSummary", ["count": String(data["excludedMissingRate"].count)]),
                      accessory: .chevron) { open("/admin/finance?section=reporting") }
      }
      if data["excludedOutOfRange"].count >= 1 {
        NessieNotice(financeCopy("cashReports.rangeSummary", ["count": String(data["excludedOutOfRange"].count)]))
      }
    }
  }

  private func sourceDetail(_ row: ChatValue, converted: ChatValue) -> String {
    var parts = [row["date"].text, row["account"].text, reportCopy(row["flow"].text), financeAmount(row)]
    if row["reversesId"] != .null { parts.append(cashCopy("kind.reversal")) }
    if row["exclusion"] != .null {
      parts.append(reportCopy(row["exclusion"].text))
    } else if row["reportAmount"] != .null {
      parts.append(financeAmount(converted, amount: row["reportAmount"].text))
      parts += [row["rate"]["rate"].text, row["rate"]["source"].text]
    }
    return parts.filter { !$0.isEmpty }.joined(separator: " · ")
  }

  @ViewBuilder private func sources(_ data: ChatValue, open: @escaping (String) -> Void) -> some View {
    NessieSection(reportCopy("sourceEntries")) {
      if data["sources"].items.isEmpty { NessieNotice(reportCopy("noActivity")) }
      ForEach(data["sources"].items, id: \.id) { row in
        NessieListRow(row["description"].text, subtitle: sourceDetail(row, converted: data["reporting"]),
                      accessory: .chevron) { open("/finance/live/cash/transactions/" + row.id) }
      }
    }
    let jump: (Int) -> Void = { page in
      var fields = report.params
      fields["page"] = String(page)
      fields["since"] = report.since
      fields["until"] = report.until
      open(report.link(fields))
    }
    let page = session.route.page
    NessiePager(page: page, hasNext: page * 25 < data["total"].count,
                onPrevious: { jump(page - 1) }, onNext: { jump(page + 1) }).nessiePageMargin()
  }

  @ViewBuilder private func exports(_ data: ChatValue, current: @escaping () -> Bool,
                                    refresh: @escaping () -> Void) -> some View {
    NessieSection(reportCopy("accountantExport")) {
      NessieNotice(reportCopy("exportHelp"))
      if saved { NessieNotice(reportCopy("exportSaved"), tone: .success) }
      CashSave(session: session, title: reportCopy("freezeExport"), path: "cash/reports/exports",
               command: report.period, current: current) { _ in
        saved = true
        refresh()
      }
    }
    ForEach(data["exports"].items, id: \.id) { item in
      ForEach(["csv", "json"], id: \.self) { format in
        let title = financeCopy("cashReports.download" + format, ["date": item["savedAt"].text])
        FinanceDownload(session: session, title: title, name: "cash-report-\(report.since)--\(report.until).\(format)",
                        path: "cash/reports/exports/" + item.id + "/" + format, current: current)
      }
    }
  }
}
