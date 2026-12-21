import Foundation

/// Keep in step with packages/screen-bar/src/finance.ts. Never interpret an unknown query
/// as an unfiltered list or a malformed record address as a new submission.
struct FinanceRoute: Equatable {
  enum Section: String, CaseIterable {
    case monthEnd
    case ledger
    case movement
    case labels
    case reports
    case reporting
    case bookReceipt
    case cashPlans
    case receipts, expenseReview, ownPayslips, ownDetails, time, home, cash, cashEdit, cashLookup
  }

  let section: Section
  let path: String
  let params: [String: String]
  let recordID: String?

  var staff: Bool { section == .expenseReview }
  var creating: Bool { path == "/finance/live/me/receipts/new" }
  var page: Int { Int(params["page"] ?? "") ?? 1 }
  var title: String {
    if section == .monthEnd { return financeCopy("cashReports.monthEnd") }
    if section == .ledger { return financeCopy("ledger.title") }
    if section == .movement { return financeCopy(recordID == nil ? "menu." + cashArea : "cash.movement") }
    if section == .labels { return financeCopy("bankSettings.tabs.labels") }
    if section == .reports { return financeCopy("menu.reports") }
    if section == .reporting { return financeCopy("reporting.settings") }
    if section == .bookReceipt { return financeCopy(recordID == nil ? "cash.action.receipt" : "cash.receiptDetails") }
    if section == .cashPlans { return financeCopy("menu." + cashArea) }
    if section == .cashLookup { return financeCopy("cash.operationLookup") }
    if section == .cashEdit { return financeCopy("cash.action." + cashAction) }
    if section == .cash { return financeCopy(recordID == nil ? "menu." + cashArea : "cash.ledger") }
    if section == .home { return financeCopy("title") }
    if section == .time { return financeCopy("payrollTime.title") }
    if section == .ownDetails { return financeCopy("financePayroll.details.title") }
    if section == .ownPayslips { return financeCopy(recordID == nil ? "employee.payslips" : "financePayroll.payslip") }
    if creating { return financeCopy("cash.action.receipt") }
    if recordID != nil { return financeCopy("cash.receipt") }
    return financeCopy(staff ? "employee.queue" : "employee.title")
  }

  private static func fields(_ address: String) -> [String: String]? {
    guard !address.contains("#"), !address.contains("\\"), !address.contains(where: \.isNewline),
      let url = URLComponents(string: address.replacingOccurrences(of: "+", with: "%20")) else { return nil }
    var query = [String: String]()
    for item in url.queryItems ?? [] {
      guard query[item.name] == nil else { return nil }
      query[item.name] = item.value ?? ""
    }
    if let raw = query["page"] {
      guard let value = Int(raw), String(value) == raw, (1...1_000_000).contains(value) else { return nil }
    }
    return query
  }

  init?(_ address: String) {
    guard let query = Self.fields(address) else { return nil }
    let path = ChatPath.pathname(address)
    func only(_ keys: String...) -> Bool { query.keys.allSatisfy(keys.contains) }
    self.path = path
    params = query
    if ["/finance", "/finance/live"].contains(path), only("entityId") {
      section = .home
      recordID = nil
    } else if path == "/finance/live/month-end", only("month", "entityId") {
      if let month = query["month"], FinanceMonth(month) == nil { return nil }
      section = .monthEnd
      recordID = nil
    } else if let ledger = LedgerAddress(path: path, params: query) {
      section = .ledger
      recordID = ledger.journal
    } else if let movement = Self.movement(path, query: query) {
      section = .movement
      recordID = movement.isEmpty ? nil : movement
    } else if path == "/admin/finance", query["section"] == "labels", only("section", "entityId") {
      section = .labels
      recordID = nil
    } else if path == "/finance/live/cash/reports", ReportAddress.valid(query) {
      section = .reports
      recordID = nil
    } else if path == "/admin/finance", query["section"] == "reporting",
      only("section", "entityId", "ratePage", "rateFrom", "rateTo", "rateDate"), RateSelection.valid(query) {
      section = .reporting
      recordID = nil
    } else if path == "/finance/live/cash/receipts/edit/receipt",
      Self.cashList("/finance/live/cash/receipts", query: query) != nil {
      section = .bookReceipt
      recordID = nil
    } else if path.hasPrefix("/finance/live/cash/receipts/"), only("page", "proposal", "entityId") {
      if let proposal = query["proposal"], UUID(uuidString: proposal) == nil { return nil }
      section = .bookReceipt
      recordID = String(path.dropFirst("/finance/live/cash/receipts/".count)).lowercased()
    } else if let plan = CashPlanAddress(path: path, params: query) {
      section = .cashPlans
      recordID = plan.id
    } else if path == "/finance/live/cash/operations", only("key", "entityId") {
      section = .cashLookup
      recordID = query["key"]?.lowercased()
    } else if let edit = Self.editor(path, query: query) {
      section = .cashEdit
      recordID = edit.count == 2 ? edit.last : nil
    } else if let cash = Self.cashList(path, query: query) {
      section = .cash
      recordID = cash.count == 2 ? cash.last : nil
    } else if let personal = Self.employee(path, query: query) {
      section = personal.0
      recordID = personal.1
    } else { return nil }
    if let recordID, UUID(uuidString: recordID) == nil { return nil }
  }

  private static func employee(_ path: String, query: [String: String]) -> (Section, String?)? {
    func only(_ keys: String...) -> Bool { query.keys.allSatisfy(keys.contains) }
    if Self.timeRoute(path, query: query) {
      return (.time, nil)
    } else if path == "/finance/live/me", query["tab"] == "details", only("tab", "entityId") {
      return (.ownDetails, nil)
    } else if path == "/finance/live/me", query["tab"] == "payslips", only("tab", "entityId") {
      return (.ownPayslips, nil)
    } else if path.hasPrefix("/finance/live/me/payslips/"), only() {
      return (.ownPayslips, String(path.dropFirst("/finance/live/me/payslips/".count)))
    } else if path == "/finance/live/cash/receipts", query["tab"] == "review",
      only("page", "tab", "submission", "entityId") {
      return (.expenseReview, query["submission"])
    } else if path == "/finance/live/me", only("page", "tab", "entityId"), (query["tab"] ?? "receipts") == "receipts" {
      return (.receipts, nil)
    } else if path == "/finance/live/me/receipts/new", only("draft") {
      if let key = query["draft"], UUID(uuidString: key) == nil { return nil }
      return (.receipts, nil)
    } else if path.hasPrefix("/finance/live/me/receipts/"), only() {
      return (.receipts, String(path.dropFirst("/finance/live/me/receipts/".count)))
    } else { return nil }
  }

  var cashArea: String { String(path.split(separator: "/").dropFirst(3).first ?? "") }

  var cashAction: String { String(path.split(separator: "/").last ?? "") }

  private static func movement(_ path: String, query: [String: String]) -> String? {
    let base = "/finance/live/cash/"
    guard query.keys.allSatisfy({ ["proposal", "entityId"].contains($0) }) else { return nil }
    if let id = query["proposal"] {
      guard UUID(uuidString: id) != nil else { return nil }
      if path == base + "transactions" || path == base + "accounts" { return "" }
    }
    let prefix = base + "transactions/"
    guard path.hasPrefix(prefix) else { return nil }
    let id = String(path.dropFirst(prefix.count))
    return UUID(uuidString: id) == nil ? nil : id.lowercased()
  }

  private static func editor(_ path: String, query: [String: String]) -> [String]? {
    let parts = path.components(separatedBy: "/edit/")
    guard parts.count == 2, let cash = cashList(parts[0], query: query) else { return nil }
    let actions: [String]
    switch cash.first {
    case "accounts" where cash.count == 2:
      actions = ["entry", "transfer", "renameAccount", "archiveAccount", "reactivateAccount"]
    case "accounts": actions = ["account"]
    case "transactions": actions = ["entry", "transfer"]
    case "suppliers": actions = ["supplier"]
    default: return nil
    }
    return actions.contains(parts[1]) ? cash : nil
  }

  private static func cashList(_ path: String, query: [String: String]) -> [String]? {
    let root = "/finance/live/cash/"
    guard path.hasPrefix(root) else { return nil }
    let parts = path.dropFirst(root.count).split(separator: "/", omittingEmptySubsequences: false).map(String.init)
    guard let area = parts.first, ["accounts", "transactions", "receipts", "suppliers"].contains(area),
      parts.count == 1 || (parts.count == 2 && area == "accounts") else { return nil }
    for (key, value) in query {
      switch key {
      case "page", "entityId": continue
      case "search" where value.utf16.count <= 160: continue
      case "since", "until":
        guard value.range(of: #"\A[0-9]{4}-[0-9]{2}-[0-9]{2}\z"#, options: .regularExpression) != nil
        else { return nil }
      case "status" where area == "receipts" && ["unposted", "posted", "voided", "all"].contains(value): continue
      case "categoryId", "tagId", "schedule":
        guard area == "transactions", UUID(uuidString: value) != nil else { return nil }
      default: return nil
      }
    }
    return parts
  }

  private static func timeRoute(_ path: String, query: [String: String]) -> Bool {
    let own = path == "/finance/live/me" && query["tab"] == "time"
    guard own || path == "/finance/live/payroll/time" else { return false }
    let ids = own ? ["period", "person"] : ["period", "person", "department"]
    return query.allSatisfy { key, value in
      key == "entityId" || (own && key == "tab") || (ids.contains(key) && UUID(uuidString: value) != nil)
    }
  }
}
