import Foundation

/// Keep in step with packages/screen-bar/src/finance.ts. Never interpret an unknown query
/// as an unfiltered list or a malformed record address as a new submission.
struct FinanceRoute: Equatable {
  enum Section: String, CaseIterable { case receipts, expenseReview, ownPayslips, ownDetails, time, home }

  let section: Section
  let path: String
  let params: [String: String]
  let recordID: String?

  var staff: Bool { section == .expenseReview }
  var creating: Bool { path == "/finance/live/me/receipts/new" }
  var page: Int { Int(params["page"] ?? "") ?? 1 }
  var title: String {
    if section == .home { return financeCopy("title") }
    if section == .time { return financeCopy("payrollTime.title") }
    if section == .ownDetails { return financeCopy("financePayroll.details.title") }
    if section == .ownPayslips { return financeCopy(recordID == nil ? "employee.payslips" : "financePayroll.payslip") }
    if creating { return financeCopy("cash.action.receipt") }
    if recordID != nil { return financeCopy("cash.receipt") }
    return financeCopy(staff ? "employee.queue" : "employee.title")
  }

  init?(_ address: String) {
    guard !address.contains("#"), !address.contains("\\"), !address.contains(where: \.isNewline),
      let url = URLComponents(string: address) else { return nil }
    let path = ChatPath.pathname(address)
    var query = [String: String]()
    for item in url.queryItems ?? [] {
      guard query[item.name] == nil else { return nil }
      query[item.name] = item.value ?? ""
    }
    func only(_ keys: String...) -> Bool { query.keys.allSatisfy(keys.contains) }
    if let raw = query["page"] {
      guard let value = Int(raw), String(value) == raw, (1...1_000_000).contains(value) else { return nil }
    }
    self.path = path
    params = query
    if ["/finance", "/finance/live"].contains(path), only("entityId") {
      section = .home
      recordID = nil
    } else if Self.timeRoute(path, query: query) {
      section = .time
      recordID = nil
    } else if path == "/finance/live/me", query["tab"] == "details", only("tab", "entityId") {
      section = .ownDetails
      recordID = nil
    } else if path == "/finance/live/me", query["tab"] == "payslips", only("tab", "entityId") {
      section = .ownPayslips
      recordID = nil
    } else if path.hasPrefix("/finance/live/me/payslips/"), only() {
      section = .ownPayslips
      recordID = String(path.dropFirst("/finance/live/me/payslips/".count))
    } else if path == "/finance/live/cash/receipts", query["tab"] == "review",
      only("page", "tab", "submission", "entityId") {
      section = .expenseReview
      recordID = query["submission"]
    } else if path == "/finance/live/me", only("page", "tab", "entityId"), (query["tab"] ?? "receipts") == "receipts" {
      section = .receipts
      recordID = nil
    } else if path == "/finance/live/me/receipts/new", only("draft") {
      if let key = query["draft"], UUID(uuidString: key) == nil { return nil }
      section = .receipts
      recordID = nil
    } else if path.hasPrefix("/finance/live/me/receipts/"), only() {
      section = .receipts
      recordID = String(path.dropFirst("/finance/live/me/receipts/".count))
    } else { return nil }
    if let recordID, UUID(uuidString: recordID) == nil { return nil }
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
