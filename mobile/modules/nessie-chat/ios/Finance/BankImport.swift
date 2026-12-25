import NessieUI
import SwiftUI

struct BankImport: View {
  let scope: BankScope
  @EnvironmentObject private var files: FinanceFiles
  @State private var account: ChatValue?
  @State private var end = ""
  @State private var closing = ""
  @State private var paste = false
  @State private var text = ""
  @State private var reviewing = false
  @State private var result = ChatValue.null
  @State private var source = [String: Any]()
  @State private var error: String?
  private var selected: ChatValue { account ?? scope.data["selectedAccount"] }

  var body: some View {
    if result != .null {
      review
    } else {
      NessieSection(cashCopy("action.import")) {
        NessieNotice(bankCopy("csvHelp"))
        if paste {
          NessieFormField(bankCopy("paste"), isRequired: true) { NessieTextArea(bankCopy("paste"), text: $text) }
        } else {
          if let selection = files.selection { NessieValueRow(bankCopy("file"), value: selection.filename) }
          NessieButton(bankCopy("useFile")) {
            files.csv = true
            files.picking = true
          }
        }
        NessieButton(bankCopy(paste ? "useFile" : "usePaste")) {
          paste.toggle()
          error = nil
        }
        if files.failed && !paste || paste && text.utf8.count > 512 * 1024 {
          NessieNotice(bankCopy("fileType"), tone: .warning)
        }
        if scope.route.account == nil {
          CashRecordChoice(session: scope.session, field: "account", area: "accounts", selected: account,
                           required: true) { account = $0 }
        } else { NessieValueRow(cashCopy("account"), value: selected["title"].text) }
        FinanceDayInput(label: bankCopy("endDate"), value: $end, required: true)
        let label = bankCopy("closingAmount") + " " + selected["currency"].text
        NessieFormField(label, isRequired: true) { NessieTextField(label, text: $closing) }
        if let error { NessieNotice(financeCopy(error), tone: .warning) }
        NessieButton(bankCopy("review"), variant: .primary, fullWidth: true, action: check).disabled(input == nil)
      }.disabled(reviewing)
        .financeUnsaved(!text.isEmpty || !end.isEmpty || !closing.isEmpty || account != nil || files.selection != nil)
    }
  }

  private var input: [String: Any]? {
    let bytes = paste ? Data(text.utf8) : files.selection?.bytes ?? Data()
    guard (1...(512 * 1024)).contains(bytes.count), paste || files.selection?.mime == "text/csv",
      LedgerAddress.day(end), let scale = financeScales[selected["currency"].text],
      let value = financeDecimal(closing, scale: scale, signed: true) else { return nil }
    var data: [String: Any] = ["accountId": selected.id, "endDate": end, "closingAmount": value,
                               "filename": NSNull(), "original": bytes.base64EncodedString()]
    if !paste { data["filename"] = files.selection?.filename }
    return data
  }

  private func check() {
    guard let input, !reviewing, scope.current() else { return }
    reviewing = true
    error = nil
    Task {
      defer { reviewing = false }
      do {
        let value = try await scope.session.scoped("cash/statements/review", body: input)
        guard scope.current(), value["accountId"].text == selected.id, value["currency"] == selected["currency"],
          case .array = value["rows"], case .array = value["issues"] else { throw URLError(.badServerResponse) }
        result = value
        source = input
      } catch { self.error = cashFailure(error) }
    }
  }

  @ViewBuilder private var review: some View {
    let issues = result["issues"].items
    let rows = result["rows"].items
    let existing = result["existingId"].text
    NessieSection(bankCopy("review")) {
      NessieValueRow(cashCopy("account"), value: selected["title"].text)
      NessieValueRow(financeDate(end), value: financeAmount(result, amount: source["closingAmount"] as? String))
      NessieNotice(bankCopy("reviewHelp"))
      if !issues.isEmpty {
        BankIssues(issues: issues)
      } else if !existing.isEmpty {
        NessieNotice(bankCopy("alreadyImported"))
        NessieButton(bankCopy("viewStatement")) { scope.statement(existing) }
      } else if rows.isEmpty {
        NessieNotice(bankCopy("emptyStatement"))
      } else if rows.allSatisfy({ $0["duplicate"].yes }) {
        NessieNotice(bankCopy("noNewRows"))
      }
      NessieButton(financeCopy("cancel")) { result = .null; source = [:] }
    }.financeUnsaved(true)
    if !rows.isEmpty { BankRows(value: result) }
    if issues.isEmpty && existing.isEmpty && (rows.isEmpty || rows.contains(where: { !$0["duplicate"].yes })) {
      NessieSection {
        CashSave(session: scope.session, title: bankCopy("saveImport"),
                 command: ["action": "statementImport", "source": source],
                 current: scope.current, saved: scope.statement)
      }
    }
  }
}

private struct BankIssues: View {
  let issues: [ChatValue]
  @State private var page = 1

  var body: some View {
    let slice = issues.indices.dropFirst((page - 1) * 25).prefix(25)
    ForEach(Array(slice), id: \.self) { index in
      let item = issues[index]
      let message = bankCopy("issue." + item["code"].text)
      let row = String(item["row"].count)
      let label = item["row"] == .null ? message : bankCopy("rowIssue", ["row": row, "message": message])
      NessieNotice(label, tone: .warning)
    }
    NessiePager(page: page, hasNext: page * 25 < issues.count, onPrevious: { page -= 1 }, onNext: { page += 1 })
  }
}

struct BankRows: View {
  let value: ChatValue
  @State private var page = 1

  var body: some View {
    let rows = value["rows"].items
    NessieSection(bankCopy("review")) {
      ForEach(Array(rows.dropFirst((page - 1) * 25).prefix(25)), id: \.self) { row in
        let parts = [bankCopy("row") + " " + String(row["row"].count), financeDate(row["date"].text),
                     row["externalId"].text, bankCopy(row["duplicate"].yes ? "duplicate" : "new")]
        NessieListRow(row["description"].text, subtitle: parts.joined(separator: " · "))
        NessieValueRow(cashCopy("amount"), value: financeAmount(value, amount: row["amount"].text))
      }
      NessiePager(page: page, hasNext: page * 25 < rows.count, onPrevious: { page -= 1 }, onNext: { page += 1 })
    }
  }
}
