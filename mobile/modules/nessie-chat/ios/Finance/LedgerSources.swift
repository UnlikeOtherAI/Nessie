import NessieUI
import SwiftUI

struct LedgerSources: View {
  let scope: LedgerScope
  @State private var showing = false
  @Environment(\.financeLeave) private var leave
  private var kind: String { scope.params["kind"] ?? "cash_entry" }

  var body: some View {
    FinanceRead(session: scope.session, load: read) { page, valid, _ in
      let rows = page["rows"].items
      if let selected = scope.params["selected"] {
        NessieButton(ledgerCopy("backToSources")) {
          if let leave { leave.go { move("selected", "") } } else { move("selected", "") }
        }.nessiePageMargin()
        if let row = rows.first(where: { $0["ref"].id == selected }), reviewable(row) {
          LedgerMatch(scope: scope, row: row, valid: valid).id(row)
        } else { NessieNotice(ledgerCopy("errors.missing")).nessiePageMargin() }
      } else {
        filter
        if rows.isEmpty { NessieNotice(ledgerCopy("noSources")).nessiePageMargin() }
        if rows.contains(where: { $0["journalId"] == .null && $0["postingAmount"] == .null }) {
          NessieButton(financeCopy("reporting.settings")) {
            if valid() { scope.open("/admin/finance", params: ["section": "reporting"]) }
          }.nessiePageMargin()
        }
        NessieSection {
          ForEach(rows.indices, id: \.self) { index in
            source(rows[index], valid: valid)
          }
          if scope.params["after"] != nil {
            NessieListRow(ledgerCopy("firstPage"), accessory: .chevron) { if valid() { move("after", "") } }
          }
          if page["next"] != .null {
            NessieListRow(ledgerCopy("nextPage"), accessory: .chevron) {
              if valid() { move("after", page["next"].text) }
            }
          }
        }
      }
    }
  }

  private var filter: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieDisclosure(ledgerCopy("sourceType"), detail: ledgerCopy(kind), isExpanded: $showing) {
        LedgerSelect(key: "sourceType", selection: Binding(get: { kind }, set: { move("kind", $0) }),
                     options: LedgerAddress.kinds)
        NessieNotice(ledgerCopy("sourceHelp"))
      }
      if let from = scope.params["from"], let until = scope.params["until"] {
        NessieNotice(from + " – " + until)
      }
      if let pin = scope.params["throughSequence"] {
        NessieNotice(ledgerCopy("sourceReportPin", ["sequence": pin]))
      }
    }.nessiePageMargin()
  }

  private func move(_ key: String, _ value: String) {
    var fields = scope.params
    if key == "kind" { fields["after"] = nil; fields["selected"] = nil }
    fields[key] = value
    scope.open("/sources", params: fields)
  }

  private func reviewable(_ row: ChatValue) -> Bool {
    scope.canPost && row["journalId"] == .null && row["date"].text >= scope.book["opensOn"].text
      && (Decimal(string: row["postingAmount"].text) ?? 0) > 0
  }

  private func status(_ row: ChatValue) -> String {
    if row["journalId"] != .null { return row["postedBySequence"].yes ? "posted" : "postedLater" }
    if row["date"].text < scope.book["opensOn"].text { return "beforeOpening" }
    if row["postingAmount"] == .null { return "unmapped" }
    return row["date"].text <= scope.book["closedThrough"].text ? "closedSource" : "unposted"
  }

  @ViewBuilder private func source(_ row: ChatValue, valid: @escaping () -> Bool) -> some View {
    let detail = [row["date"].text, financeAmount(row), ledgerCopy(status(row))].joined(separator: " · ")
    let title = row["label"].text
    if row["journalId"] != .null || reviewable(row) {
      NessieListRow(title, subtitle: detail, accessory: .chevron) {
        guard valid() else { return }
        if row["journalId"] != .null {
          let pin = row["postedBySequence"].yes ? scope.params["throughSequence"] : nil
          scope.journal(row["journalId"].text, params: ["throughSequence": pin ?? ""])
        } else { move("selected", row["ref"].id) }
      }
    } else { NessieListRow(title, subtitle: detail) }
  }

  private func read() async throws -> ChatValue {
    var query = scope.params.filter { !["selected", "entityId"].contains($0.key) }
    query["kind"] = kind
    let page = try await scope.session.scoped(financePath("general-ledger/sources", query))
    guard page["next"] == .null || UUID(uuidString: page["next"].text) != nil,
      case .array(let rows) = page["rows"], rows.count <= 40,
      rows.allSatisfy({ $0["ref"]["kind"].text == kind && UUID(uuidString: $0["ref"].id) != nil
        && ($0["journalId"] == .null || UUID(uuidString: $0["journalId"].text) != nil)
        && LedgerAddress.day($0["date"].text) }) else { throw URLError(.badServerResponse) }
    return page
  }
}

private struct LedgerMatch: View {
  let scope: LedgerScope
  let row: ChatValue
  let valid: () -> Bool

  var body: some View {
    FinanceRead(session: scope.session, load: load) { data, current, _ in
      if data["more"].yes { NessieNotice(ledgerCopy("moreMatches")).nessiePageMargin() }
      LedgerJournalForm(scope: scope, valid: { valid() && current() }, source: row, matches: data["rows"].items)
    }
  }

  private func load() async throws -> ChatValue {
    let ref = row["ref"]
    let kind = ref["kind"].text
    if !["cash_entry", "native_settlement", "native_refund"].contains(kind) { return .null }
    let data = try await scope.session.scoped("general-ledger/sources/" + kind + "/" + ref.id + "/counterparts")
    guard case .array(let rows) = data["rows"], rows.allSatisfy({
      LedgerAddress.kinds.contains($0["ref"]["kind"].text) && UUID(uuidString: $0["ref"].id) != nil
    }) else { throw URLError(.badServerResponse) }
    return data
  }
}

struct LedgerJournalForm: View {
  let scope: LedgerScope
  let valid: () -> Bool
  let source: ChatValue
  let matches: [ChatValue]
  @State private var draft: LedgerPosting
  @State private var start: LedgerPosting
  private var currency: String { scope.book["currency"].text }

  init(scope: LedgerScope, valid: @escaping () -> Bool, source: ChatValue = .null, matches: [ChatValue] = []) {
    self.scope = scope
    self.valid = valid
    self.source = source
    self.matches = matches
    let posting = LedgerPosting(today: scope.today, source: source)
    _draft = State(initialValue: posting)
    _start = State(initialValue: posting)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if source != .null {
        evidence
      } else {
        LedgerSelect(key: "journalKind", selection: $draft.kind,
                     options: ["opening", "manual", "accrual", "adjustment"])
          .onChange(of: draft.kind) { _, kind in
            if kind == "opening" { draft.date = scope.book["opensOn"].text }
          }
        FinanceDayInput(label: ledgerCopy("effectiveDate"), value: $draft.date, required: true)
      }
      LedgerInput(key: "memo", text: $draft.memo)
      ForEach($draft.lines) { $line in
        lineFields($line)
      }
      NessieButton(ledgerCopy("addLine"), fullWidth: true) {
        draft.lines.append(LedgerLine(side: "credit"))
      }.disabled(draft.lines.count >= 100)
      if draft.lines.allSatisfy({ !$0.amount.isEmpty && !$0.account.isEmpty }),
        draft.entries(accounts: Set(scope.accounts.map(\.id)), currency: currency,
                      expected: source["postingAmount"].text) == nil {
        NessieNotice(ledgerCopy("errors.unbalanced"), tone: .warning)
      }
      LedgerSave(scope: scope, label: "post", command: draft.command(scope.data, source: source, matches: matches),
                 valid: valid)
    }.nessiePageMargin().financeUnsaved(draft != start)
  }

  @ViewBuilder private func lineFields(_ line: Binding<LedgerLine>) -> some View {
    let id = line.wrappedValue.id
    let position = draft.lines.firstIndex { $0.id == id } ?? 0
    NessieFormField(ledgerCopy("line", ["number": String(position + 1)]), isRequired: true) {
      NessieSelect(ledgerCopy("account"), selection: line.account,
                   options: scope.accounts.map { NessieOption($0.id, ledgerName($0)) })
    }
    LedgerSelect(key: "side", selection: line.side, options: ["debit", "credit"])
    let title = ledgerCopy("amount", ["currency": currency])
    NessieFormField(title, isRequired: true) {
      NessieTextField(title, text: line.amount).keyboardType(.decimalPad)
    }
    if draft.lines.count > 2 {
      NessieButton(ledgerCopy("removeLine")) { draft.lines.removeAll { $0.id == id } }
    }
  }

  @ViewBuilder private var evidence: some View {
    NessieNotice([source["label"].text, source["date"].text, financeAmount(source)].joined(separator: " · "))
    if source["rate"] != .null {
      NessieNotice(ledgerCopy("rate", ["rate": source["rate"]["value"].text, "source": source["rate"]["source"].text]))
    }
    NessieNotice(ledgerCopy("sourcePostingAmount", ["amount": source["postingAmount"].text, "currency": currency]))
    if source["date"].text <= scope.book["closedThrough"].text {
      NessieNotice(ledgerCopy("priorPeriodHelp"))
      FinanceDayInput(label: ledgerCopy("effectiveDate"), value: $draft.date, required: true)
      LedgerInput(key: "priorPeriodReason", text: $draft.priorReason)
    }
    if !matches.isEmpty {
      NessieNotice(ledgerCopy("samePaymentHelp"))
      ForEach(matches.filter { $0["journalId"] != .null }, id: \.self) { row in
        NessieNotice(row["label"].text + " · " + ledgerCopy("posted"))
      }
      NessieFormField(ledgerCopy("samePayment"), isRequired: true) {
        let available = matches.filter { $0["journalId"] == .null }
        let options = available.map { NessieOption($0["ref"].id, $0["label"].text) }
        NessieSelect(ledgerCopy("choose"), selection: $draft.alias,
                     options: options + [NessieOption("separate", ledgerCopy("keepSeparate"))])
      }
      if draft.alias == "separate" { LedgerInput(key: "reason", text: $draft.separateReason) }
    }
  }
}
