import Foundation

struct ReportAddress {
  static let root = "/finance/live/cash/reports"
  static let flows = ["receipts", "payments", "transfers"]
  static let kinds = ["trial_balance", "profit_and_loss", "balance_sheet", "earnings"]

  let params: [String: String]
  let start: String
  let since: String
  let until: String
  let accounting: Bool
  var kind: String { params["statement"] ?? "trial_balance" }

  init(route: FinanceRoute, through: String) {
    params = route.params
    accounting = params["view"] == "accounting"
    start = accounting ? "from" : "since"
    since = params[start] ?? String(through.prefix(8)) + "01"
    until = params["until"] ?? through
  }

  var period: [String: String] {
    var fields = [start: since, "until": until]
    for key in accounting ? ["bookId", "throughSequence"] : ["currency"] { fields[key] = params[key] }
    return fields
  }

  static func valid(_ fields: [String: String]) -> Bool {
    let cash = (fields["view"] ?? "cash") == "cash"
    let first = cash ? "since" : "from"
    let keys = Set(fields.keys).subtracting(["entityId", "view", first, "until"])
    guard (fields[first] ?? "") <= (fields["until"] ?? "9999-12-31"),
      [first, "until"].compactMap({ fields[$0] }).allSatisfy(LedgerAddress.day) else { return false }
    if cash {
      return keys.isSubset(of: ["currency", "sourceCurrency", "page", "flow"])
        && ["currency", "sourceCurrency"].compactMap { fields[$0] }.allSatisfy(financeCurrencies.contains)
        && flows.contains(fields["flow"] ?? "receipts")
    }
    guard fields["view"] == "accounting", kinds.contains(fields["statement"] ?? "trial_balance"),
      keys.isSubset(of: ["bookId", "throughSequence", "account", "mode", "statement", "activityPage"]),
      keys.contains("bookId") == keys.contains("throughSequence") else { return false }
    if let book = fields["bookId"] {
      guard UUID(uuidString: book) != nil, LedgerAddress.sequence(fields["throughSequence"] ?? "") else { return false }
    }
    guard let account = fields["account"] else { return keys.isDisjoint(with: ["mode", "activityPage"]) }
    let page = fields["activityPage"] ?? "1"
    return UUID(uuidString: account) != nil && fields["bookId"] != nil
      && ["closing", "period", "prior"].contains(fields["mode"] ?? "")
      && Int(page).map { String($0) == page && (1...1_000_000).contains($0) } == true
  }
}
