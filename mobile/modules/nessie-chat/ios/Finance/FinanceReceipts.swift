import NessieUI
import SwiftUI

struct FinanceReceipts: View {
  let session: FinanceSession
  @Environment(\.financeBusinessName) private var business
  @Environment(\.financeBusinessNames) private var businesses
  private var route: FinanceRoute { session.route }
  private var base: String { route.staff ? "expense-review" : "me/receipts" }
  private var includeEmployeeTabs: Bool { !route.staff && route.recordID == nil && !route.creating }

  var body: some View {
    FinanceRead(session: session, load: load) { loaded, current, refresh in
      let data = loaded.data
      // The business that holds an opened receipt, when a staff row says so.
      let opened = data["rows"].items.first(where: { $0.id == route.recordID })
      let owner = route.staff ? opened?["entityId"].text ?? "" : ""
      FinanceScreen(refresh: { refresh() }, content: {
        if let recordID = route.recordID {
          if let row = data["rows"].items.first(where: { $0.id == recordID }) {
            FinanceSubmission(session: session, row: row, current: current, refresh: refresh)
              .id(row["revision"].count)
          } else { NessieErrorState(financeCopy("cash.recordMissing")) }
        } else if route.creating {
          FinanceReceiptForm(session: session, row: nil, current: current) {
            session.open("/finance/live/me/receipts/" + $0)
          }
        } else {
          if !route.staff {
            FinanceEmployeeTabSection(session: session, tabs: loaded.tabs, current: current)
            NessieButton(financeCopy("cash.action.receipt"), variant: .primary, fullWidth: true) {
              if current() { session.open("/finance/live/me/receipts/new?draft=" + UUID().uuidString.lowercased()) }
            }.nessiePageMargin()
          }
          inventory(data, current: current)
        }
      })
      // A link can open a receipt that another business holds. The page is named for that business, and
      // later pages follow it. An archived one is not named at all.
      .environment(\.financeBusinessName, owner.isEmpty ? business : businesses[owner])
      .task(id: businesses[owner]) {
        if businesses[owner] != nil && current() { FinanceBusiness.choose(owner, session) }
      }
    }
  }

  private func load() async throws -> (data: ChatValue, tabs: [String]) {
    let search = route.recordID.map { "?page=1&id=" + $0 } ?? "?page=" + String(route.page)
    async let receiptsRead = session.scoped(base + search)
    async let tabsRead = includeEmployeeTabs ? loadEmployeeTabs(session) : []
    let (data, tabs) = try await (receiptsRead, tabsRead)
    guard case .array(let rows) = data["rows"], case .flag = data["more"],
      rows.allSatisfy({ UUID(uuidString: $0.id) != nil && $0["revision"].count >= 1 &&
        ["accepted", "sent", "returned"].contains($0["state"].text) && !$0["facts"]["label"].text.isEmpty })
    else { throw URLError(.badServerResponse) }
    return (data, tabs)
  }

  @ViewBuilder private func inventory(_ data: ChatValue, current: @escaping () -> Bool) -> some View {
    let rows = data["rows"].items
    let list = route.staff ? "/finance/live/cash/receipts?tab=review&" : "/finance/live/me?"
    if rows.isEmpty {
      NessieEmptyState(financeCopy("employee.empty"), message: route.staff ? nil : financeCopy("employee.intro"))
    } else {
      NessieSection(financeCopy("menu.receipts")) {
        ForEach(rows, id: \.id) { row in
          let facts = row["facts"]
          NessieDataRow(
            facts["label"].text, subtitle: financeDate(facts["date"].text),
            amount: financeAmount(facts["money"]), status: financeCopy("employee." + row["state"].text),
            statusTone: receiptTone(row)
          ) {
            if current() {
              session.open((route.staff ? list + "submission=" : "/finance/live/me/receipts/") + row.id)
            }
          }
        }
      }
    }
    NessiePager(page: route.page, hasNext: data["more"].yes,
                onPrevious: { if current() { session.open(list + "page=" + String(route.page - 1)) } },
                onNext: { if current() { session.open(list + "page=" + String(route.page + 1)) } })
      .nessiePageMargin()
  }
}

private func loadEmployeeTab(_ session: FinanceSession, _ tab: String) async throws -> String? {
  do {
    let result = try await session.scoped("me/" + tab)
    if result["available"].yes || (tab == "time" && result["own"].yes && !result["periods"].items.isEmpty) {
      return tab
    }
    return nil
  } catch {
    try Task.checkCancellation()
    return nil
  }
}

private func loadEmployeeTabs(_ session: FinanceSession) async throws -> [String] {
  async let payslips = loadEmployeeTab(session, "payslips")
  async let details = loadEmployeeTab(session, "details")
  async let time = loadEmployeeTab(session, "time")
  return try await [payslips, details, time].compactMap { $0 }
}

private struct FinanceEmployeeTabSection: View {
  let session: FinanceSession
  let tabs: [String]
  let current: () -> Bool

  var body: some View {
    if !tabs.isEmpty {
      NessieSection {
        ForEach(tabs, id: \.self) { tab in
          let label = tab == "time" ? "payrollTime.title" : tab == "details" ? "financePayroll.details.title"
            : "employee.payslips"
          NessieListRow(financeCopy(label), accessory: .chevron) {
            if current() { session.open("/finance/live/me?tab=" + tab) }
          }
        }
      }
    }
  }
}

private func receiptTone(_ row: ChatValue) -> NessieTone {
  switch row["state"].text {
  case "accepted": return .success
  case "returned": return .warning
  default: return .info
  }
}

func financeInstant(_ raw: String) -> String {
  guard let date = workDate(raw) else { return "" }
  return date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: chatLocale()))
}

func financeDate(_ raw: String) -> String {
  let date = DateFormatter()
  date.locale = Locale(identifier: "en_US_POSIX")
  date.timeZone = TimeZone(secondsFromGMT: 0)
  date.dateFormat = "yyyy-MM-dd"
  guard let day = date.date(from: raw) else { return raw }
  date.locale = chatLocale()
  date.dateStyle = .medium
  date.timeStyle = .none
  return date.string(from: day)
}

/// Keep decimal text out of binary floating-point even when the device currency differs.
func financeAmount(_ money: ChatValue, amount: String? = nil) -> String {
  let raw = amount ?? money["amount"].text
  let code = money["currency"].text
  let fallback = raw + " " + code
  guard let decimal = Decimal(string: raw, locale: Locale(identifier: "en_US_POSIX")) else { return fallback }
  let format = NumberFormatter()
  format.locale = chatLocale()
  format.numberStyle = .currency
  format.currencyCode = code
  format.minimumFractionDigits = code == "JPY" ? 0 : code == "KWD" ? 3 : 2
  let precision = raw.split(separator: ".").dropFirst().first?.count ?? 0
  format.maximumFractionDigits = max(format.minimumFractionDigits, precision)
  return format.string(from: NSDecimalNumber(decimal: decimal)) ?? fallback
}

private struct FinanceSubmission: View {
  let session: FinanceSession
  let row: ChatValue
  let current: () -> Bool
  let refresh: () -> Void
  @State private var returning = false
  @State private var reason = ""
  @State private var busy = false
  @State private var errorKey: String?
  @Environment(\.financeBusinessNames) private var businesses

  // A staff row says whose books hold the receipt. The file and the decision go to those books.
  private func owned(_ path: String) -> String {
    let owner = row["entityId"].text
    return FinanceBookPath.named(path, owner.isEmpty ? nil : owner)
  }

  private var receiptAddress: String {
    let address = "/finance/live/cash/receipts/" + row["receiptId"].text
    let owner = row["entityId"].text
    return businesses.isEmpty || owner.isEmpty ? address : address + "?entityId=" + owner
  }

  var body: some View {
    NessieNotice(row["reason"].text, title: financeCopy("employee." + row["state"].text), tone: receiptTone(row))
      .nessiePageMargin()
    facts(row["facts"])
    history
    let base = session.route.staff ? "expense-review" : "me/receipts"
    FinanceDownload(session: session, title: financeCopy("cash.download"), name: row["filename"].text,
                    path: owned(base + "/" + row.id + "/original"), current: current)
    if session.route.staff {
      if row["state"].text == "sent" { review }
      if row["state"].text == "accepted", UUID(uuidString: row["receiptId"].text) != nil {
        NessieButton(financeCopy("cash.openReceipt"), variant: .primary, fullWidth: true) {
          if current() { session.open(receiptAddress) }
        }.nessiePageMargin()
      }
    } else if row["state"].text == "returned" {
      FinanceReceiptForm(session: session, row: row, current: current) { _ in refresh() }
    }
    if let errorKey { NessieErrorState(financeCopy(errorKey), layout: .inline, retry: refresh) }
  }

  private func facts(_ value: ChatValue) -> some View {
    let money = value["money"]
    return NessieSection {
      NessieValueRow(financeCopy("cash.description"), value: value["label"].text)
      if !value["merchant"].text.isEmpty { NessieValueRow(financeCopy("cash.merchant"), value: value["merchant"].text) }
      NessieValueRow(financeCopy("cash.amount"), value: financeAmount(money))
      NessieValueRow(financeCopy("cash.date"), value: financeDate(value["date"].text))
      if !value["vatAmount"].text.isEmpty {
        NessieValueRow(financeCopy("cash.vatAmount"), value: financeAmount(money, amount: value["vatAmount"].text))
      }
      NessieValueRow(financeCopy("employee.whoPaid"),
                     value: financeCopy(value["paidBy"].text == "company" ? "employee.company" : "employee.personal"))
    }
  }

  @ViewBuilder private var history: some View {
    if case .array(let entries) = row["returns"] {
      let missing = entries.count < (row["revision"].count - 1) / 2
      if missing || !entries.isEmpty {
        NessieSectionHeader(financeCopy("employee.previousSubmissions"))
        ForEach(entries, id: \.self) { entry in
          NessieSectionHeader(financeCopy("employee.submittedOn", ["when": financeInstant(entry["submittedAt"].text)]))
          facts(entry["facts"])
          let date = entry["reviewedAt"].text
          NessieNotice(entry["reason"].text,
                       title: date.isEmpty ? nil : financeCopy("employee.returnedOn", ["when": financeInstant(date)]),
                       tone: .warning).nessiePageMargin()
        }
        if missing { NessieNotice(financeCopy("employee.earlierUnavailable")).nessiePageMargin() }
      }
    }
  }

  private var note: String { reason.trimmingCharacters(in: .whitespacesAndNewlines) }

  private var review: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if returning {
        NessieFormField(financeCopy("employee.reason"), isRequired: true) {
          NessieTextArea(financeCopy("employee.reason"), text: $reason)
        }
      } else {
        NessieButton(financeCopy("employee.accept"), variant: .primary, fullWidth: true) { decide(nil) }
      }
      NessieButton(financeCopy("employee.return"), fullWidth: true) {
        if returning { decide(note) } else { returning = true }
      }.disabled(returning && (note.isEmpty || note.utf16.count > 500))
      if returning { NessieButton(L("Cancel"), fullWidth: true) { returning = false } }
    }
    .disabled(busy || errorKey == "employee.uncertain")
    .nessiePageMargin()
  }

  private func decide(_ reason: String?) {
    guard current(), !busy, row["state"].text == "sent" else { return }
    busy = true
    var body: [String: Any] = ["revision": row["revision"].count]
    if let reason { body["reason"] = reason }
    Task {
      defer { busy = false }
      do {
        let path = session.booked(owned("expense-review/" + row.id))
        try await session.api.get("/api/v1/finance/" + path, "POST", body)
        refresh()
      } catch { errorKey = financeFailure(error) }
    }
  }

}

func financeFailure(_ error: Error) -> String {
  switch (error as? ChatFailure)?.status {
  case 401, 403: return "cash.denied"
  case 404, 409: return "cash.conflict"
  case 400, 413: return "cash.invalid"
  default: return "employee.uncertain"
  }
}
