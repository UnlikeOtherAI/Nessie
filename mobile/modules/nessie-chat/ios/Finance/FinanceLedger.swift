import NessieUI
import SwiftUI

func ledgerCopy(_ key: String, _ values: [String: String] = [:]) -> String {
  financeCopy("ledger." + key, values)
}

func ledgerError(_ error: Error) -> String {
  guard let failure = error as? ChatFailure else { return "unavailable" }
  if failure.status == 403 || failure.status == 401 { return "denied" }
  let reasons = ["FINANCE_GL_INVALID": "invalid", "FINANCE_GL_CONFLICT": "conflict",
                 "FINANCE_GL_CLOSED": "closed", "FINANCE_GL_UNBALANCED": "unbalanced",
                 "FINANCE_GL_UNMAPPED": "unmapped", "FINANCE_GL_NOT_FOUND": "missing"]
  return reasons[failure.code] ?? "unavailable"
}

func ledgerName(_ row: ChatValue) -> String { row["code"].text + " · " + row["name"].text }

struct LedgerScope {
  let session: FinanceSession
  let data: ChatValue
  let current: () -> Bool
  let refresh: () -> Void
  var params: [String: String] { session.route.params }
  var accounts: [ChatValue] { data["accounts"].items }
  var book: ChatValue { data["book"] }
  var today: String { data["today"].text }
  var write: Bool { data["canWrite"].yes }
  var canPost: Bool { write && accounts.count >= 2 }
  var settings: Bool { session.route.path == "/admin/finance" }

  func open(_ area: String, params: [String: String] = [:]) {
    guard current() else { return }
    var fields = params
    fields["entityId"] = self.params["entityId"]
    let path = area.hasPrefix("/admin/") ? area : LedgerAddress.root + area
    session.open(financePath(path, fields))
  }

  func settingsLink(_ add: Bool = false) {
    open("/admin/finance", params: ["section": "ledger", "add": add ? "account" : ""])
  }

  func journal(_ id: String, params: [String: String] = [:]) {
    if UUID(uuidString: id) != nil { open("/journals/" + id, params: params) }
  }
}

struct FinanceLedger: View {
  @Environment(\.financeLeave) private var leave
  let session: FinanceSession
  private var path: String { session.route.path }
  private var area: String { String(path.split(separator: "/").last ?? "") }
  private let tabs = ["accounts", "history", "sources", "close"]

  var body: some View {
    FinanceRead(session: session, load: workspace) { data, current, refresh in
      let scope = LedgerScope(session: session, data: data, current: current, refresh: refresh)
      FinanceScreen(refresh: { refresh() }, content: {
        if scope.settings { FinanceSettingsTabs(session: session, section: "ledger", current: current) }
        if path == LedgerAddress.root { LedgerProposals(scope: scope) }
        if scope.book == .null {
          NessieNotice(ledgerCopy("setupHelp")).nessiePageMargin()
          if !scope.write {
            LedgerDenied(scope: scope)
          } else if scope.settings {
            LedgerSetup(scope: scope, setup: true)
          } else {
            NessieSection {
              NessieListRow(financeCopy("bankSettings.settings"), accessory: .chevron) { scope.settingsLink() }
            }
          }
        } else {
          active(scope).id(scope.book.id)
        }
      })
    }
  }

  @ViewBuilder private func active(_ scope: LedgerScope) -> some View {
    if scope.settings || path.hasSuffix("/accounts/new") {
      NessieSection {
        NessieValueRow(ledgerCopy("currency"), value: scope.book["currency"].text)
        NessieValueRow(ledgerCopy("opensOn"), value: financeDate(scope.book["opensOn"].text))
      }
      if scope.write {
        if !scope.settings || scope.params["add"] == "account" {
          LedgerSetup(scope: scope, setup: false)
        } else { addAccount(scope) }
      }
    } else if path.hasSuffix("/journals/new") {
      if scope.canPost {
        LedgerJournalForm(scope: scope, valid: scope.current)
      } else { LedgerDenied(scope: scope) }
    } else if let id = session.route.recordID {
      LedgerJournal(scope: scope, id: id)
    } else {
      NessieTabStrip(selection: Binding(
        get: { tabs.contains(area) ? area : "accounts" },
        set: { next in
          let move = { scope.open(next == "accounts" ? "" : "/" + next) }
          if let leave { leave.go(move) } else { move() }
        }
      ), tabs: tabs.map { NessieTab($0, ledgerCopy($0)) })
      switch area {
      case "history": LedgerHistory(scope: scope)
      case "sources": LedgerSources(scope: scope)
      case "close": LedgerClose(scope: scope)
      default: chart(scope)
      }
    }
  }

  @ViewBuilder private func chart(_ scope: LedgerScope) -> some View {
    if scope.write { addAccount(scope) }
    if scope.accounts.isEmpty {
      NessieNotice(ledgerCopy("noAccounts")).nessiePageMargin()
    } else {
      NessieSection {
        ForEach(scope.accounts, id: \.id) { row in
          NessieListRow(ledgerName(row), subtitle: ledgerCopy(row["kind"].text), accessory: .chevron) {
            scope.open("/history", params: ["accountId": row.id])
          }
        }
      }
    }
  }

  private func addAccount(_ scope: LedgerScope) -> some View {
    NessieButton(ledgerCopy("addAccount"), fullWidth: true) { scope.settingsLink(true) }.nessiePageMargin()
  }

  private func workspace() async throws -> ChatValue {
    let data = try await session.scoped("general-ledger")
    let book = data["book"]
    guard case .flag = data["canWrite"], case .flag = data["canClose"], LedgerAddress.day(data["today"].text),
      book == .null || (UUID(uuidString: book.id) != nil && financeScales[book["currency"].text] != nil
        && LedgerAddress.sequence(book["throughSequence"].text) && LedgerAddress.day(book["opensOn"].text)
        && (book["closedThrough"] == .null || LedgerAddress.day(book["closedThrough"].text))),
      case .array(let rows) = data["accounts"], rows.allSatisfy({ UUID(uuidString: $0.id) != nil }),
      Set(rows.map(\.id)).count == rows.count else { throw URLError(.badServerResponse) }
    return data
  }
}

struct LedgerDenied: View {
  let scope: LedgerScope
  var body: some View {
    NessieNotice(ledgerCopy("errors.denied")).nessiePageMargin()
    NessieSection {
      NessieListRow(financeCopy("bankSettings.tabs.access"), accessory: .chevron) {
        scope.open("/admin/finance", params: ["section": "access"])
      }
    }
  }
}

extension FinanceSession {
  func settingsAddress(_ section: String, employer: String = "") -> String {
    financePath("/admin/finance", [
      "section": section == "banks" ? "" : section, "entityId": route.params["entityId"] ?? "", "employer": employer
    ])
  }
}

struct FinanceSettingsTabs: View {
  let session: FinanceSession
  let section: String
  let current: () -> Bool
  @Environment(\.financeLeave) private var leave
  private let tabs = ["entities", "banks", "reporting", "labels", "issuer", "ledger", "access", "employers", "payroll"]
  var body: some View {
    NessieTabStrip(selection: Binding(get: { section }, set: {
      let next = $0
      let move = { if current() { session.open(session.settingsAddress(next)) } }
      if let leave { leave.go(move) } else { move() }
    }), tabs: tabs.map { NessieTab($0, financeCopy("bankSettings.tabs." + $0)) })
  }
}
