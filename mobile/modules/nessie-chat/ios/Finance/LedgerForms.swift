import NessieUI
import SwiftUI

struct LedgerSave: View {
  let scope: LedgerScope
  let label: String
  let command: [String: Any]?
  var valid: () -> Bool = { true }
  @State private var saving = false
  @State private var failure: String?
  @State private var saved = false

  var body: some View {
    if let failure { NessieErrorState(ledgerCopy("errors." + failure), layout: .inline) }
    if saved {
      NessieNotice(cashCopy("saved"), tone: .success)
    } else {
      NessieButton(ledgerCopy(label), variant: .primary, fullWidth: true, action: save)
        .disabled(saving || command == nil)
    }
  }

  private func save() {
    guard let command, !saving, !saved, scope.current(), valid() else { return }
    saving = true
    failure = nil
    Task {
      defer { saving = false }
      do {
        let receipt = try await scope.session.submit("general-ledger", command: command, current: {
          scope.current() && valid()
        }, accept: { UUID(uuidString: $0.id) != nil && LedgerAddress.sequence($0["sequence"].text) })
        saved = true
        guard scope.current() else { return }
        switch command["action"] as? String {
        case "post", "reverse": scope.journal(receipt.id)
        case "account": scope.open("")
        default: scope.refresh()
        }
      } catch { failure = ledgerError(error) }
    }
  }
}

struct LedgerSetup: View {
  let scope: LedgerScope
  let setup: Bool
  @State private var code = ""
  @State private var name = ""
  @State private var kind = ""
  @State private var date = ""
  @State private var currency = ""
  private let types = ["asset", "liability", "equity", "income", "expense"]

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if setup {
        NessieFormField(ledgerCopy("currency"), isRequired: true) {
          NessieSelect(ledgerCopy("choose"), selection: $currency,
                       options: financeCurrencies.map { NessieOption($0, $0) })
        }
        FinanceDayInput(label: ledgerCopy("opensOn"), value: $date, required: true)
      } else {
        LedgerInput(key: "code", text: $code, limit: 24)
        LedgerInput(key: "name", text: $name)
        LedgerSelect(key: "accountKind", selection: $kind, options: types)
      }
      LedgerSave(scope: scope, label: setup ? "createBooks" : "addAccount", command: command)
    }.nessiePageMargin()
    .financeUnsaved(!code.isEmpty || !name.isEmpty || !kind.isEmpty || !currency.isEmpty
      || !date.isEmpty && date != scope.today)
    .onAppear { if date.isEmpty { date = scope.today } }
  }

  private var command: [String: Any]? {
    guard scope.write else { return nil }
    if setup {
      guard financeCurrencies.contains(currency), LedgerAddress.day(date) else { return nil }
      return ["action": "setup", "opensOn": date, "currency": currency]
    }
    let value = code.uppercased().trimmingCharacters(in: .whitespacesAndNewlines)
    guard value.range(of: #"\A[A-Z0-9][A-Z0-9.-]{0,23}\z"#, options: .regularExpression) != nil,
      let name = ledgerText(name), types.contains(kind) else { return nil }
    return ["action": "account", "name": name, "kind": kind, "code": value]
  }
}

struct LedgerInput: View {
  let key: String
  @Binding var text: String
  var limit = 240

  var body: some View {
    NessieFormField(ledgerCopy(key), isRequired: true) {
      NessieTextField(ledgerCopy(key), text: $text)
      if text.utf16.count > limit { NessieNotice(ledgerCopy("errors.invalid"), tone: .warning) }
    }
  }
}

struct LedgerSelect: View {
  let key: String
  @Binding var selection: String
  let options: [String]

  var body: some View {
    NessieFormField(ledgerCopy(key), isRequired: true) {
      NessieSelect(ledgerCopy("choose"), selection: $selection,
                   options: options.map { NessieOption($0, ledgerCopy($0)) })
    }
  }
}

struct LedgerClose: View {
  let scope: LedgerScope
  @State private var date = ""
  @State private var reason = ""
  @State private var acknowledged: String?
  private var previous: String { scope.book["closedThrough"].text }
  private var eligible: Bool { date >= scope.book["opensOn"].text && date > previous && date <= scope.today }

  var body: some View {
    let message = previous.isEmpty ? ledgerCopy("noClose") : ledgerCopy("currentClose", ["date": previous])
    NessieNotice(message).nessiePageMargin()
    NessieSection {
      NessieListRow(financeCopy("menu.reports"), accessory: .chevron) {
        if scope.current() { scope.session.open("/finance/live/cash/reports") }
      }
    }
    if scope.data["canClose"].yes {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        NessieNotice(ledgerCopy("closeHelp"), tone: .warning)
        FinanceDayInput(label: ledgerCopy("closeThrough"), value: $date, required: true)
        LedgerInput(key: "reason", text: $reason)
        if eligible {
          FinanceRead(session: scope.session, load: review) { coverage, valid, _ in
            close(coverage, valid: valid)
          }.id(date).id(scope.book["throughSequence"].text)
        } else if !date.isEmpty { NessieNotice(ledgerCopy("errors.closed"), tone: .warning) }
      }.nessiePageMargin().financeUnsaved(!date.isEmpty || !reason.isEmpty)
    } else { LedgerDenied(scope: scope) }
  }

  private func review() async throws -> ChatValue {
    let data = try await scope.session.scoped("general-ledger/close-review?until=" + date)
    guard data["until"].text == date, LedgerAddress.day(data["from"].text),
      data["pending"] == .number(Double(data["pending"].count)), (0...Int(Int32.max)).contains(data["pending"].count),
      data["hash"].text.range(of: #"\A[a-f0-9]{64}\z"#, options: .regularExpression) != nil
    else { throw URLError(.badServerResponse) }
    return data
  }

  @ViewBuilder private func close(_ coverage: ChatValue, valid: @escaping () -> Bool) -> some View {
    let hash = coverage["hash"].text
    let sequence = scope.book["throughSequence"].text
    let identity = sequence + ":" + date + ":" + hash
    let pending = coverage["pending"].count
    let from = coverage["from"].text
    NessieNotice(ledgerCopy("closeCoverage", ["count": String(pending), "from": from, "until": date]))
    if pending > 0 {
      NessieButton(ledgerCopy("sources")) {
        if valid() { scope.open("/sources", params: ["from": from, "until": date]) }
      }
      NessieSwitchRow(ledgerCopy("acknowledgeCloseCoverage"), isOn: Binding(
        get: { acknowledged == identity }, set: { acknowledged = $0 ? identity : nil }
      ))
    }
    let ready = pending == 0 || acknowledged == identity
    let command: [String: Any]? = ledgerText(reason).map {
      ["action": "close", "date": date, "memo": $0, "expectedThroughSequence": sequence, "expectedSourceCoverage": hash]
    }
    LedgerSave(scope: scope, label: "closePeriod", command: ready ? command : nil, valid: valid)
  }
}
