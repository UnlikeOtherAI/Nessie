import Foundation

struct LedgerAddress {
  static let root = "/finance/live/general-ledger"
  static let kinds = ["cash_entry", "native_document", "native_settlement", "native_refund",
                      "payable_bill", "payable_adjustment"]
  let journal: String?

  init?(path: String, params: [String: String]) {
    let area = String(path.dropFirst(Self.root.count))
    let keys = Set(params.keys).subtracting(["entityId"])
    if path == "/admin/finance" {
      guard keys.isSubset(of: ["section", "add"]), params["section"] == "ledger",
        params["add"] == nil || params["add"] == "account" else { return nil }
    } else if path == Self.root {
      guard keys.isSubset(of: ["proposal"]) else { return nil }
    } else if path.hasPrefix(Self.root + "/") {
      let common = ["from", "until", "throughSequence"]
      switch area {
      case "/accounts", "/accounts/new", "/close", "/journals/new":
        guard keys.isEmpty else { return nil }
      case "/sources":
        guard keys.isSubset(of: common + ["kind", "after", "selected"]),
          Self.kinds.contains(params["kind"] ?? "cash_entry") else { return nil }
      default:
        guard area == "/history" || area.hasPrefix("/journals/"),
          keys.isSubset(of: common + ["before", "accountId"]) else { return nil }
      }
    } else { return nil }
    journal = area.hasPrefix("/journals/") && area != "/journals/new" ? String(area.dropFirst(10)) : nil
    guard Self.valid(params), journal.map({ UUID(uuidString: $0) != nil }) ?? true else { return nil }
  }

  static func sequence(_ value: String) -> Bool {
    value.range(of: #"\A[1-9][0-9]{0,17}\z"#, options: .regularExpression) != nil
  }

  static func day(_ text: String) -> Bool {
    guard text.utf8.count == 10, let month = FinanceMonth(String(text.prefix(7))) else { return false }
    let ending = String(text.suffix(2))
    guard let day = Int(ending), (1...31).contains(day) else { return false }
    return text == month.value + String(format: "-%02d", day) && text <= month.until
  }

  private static func valid(_ fields: [String: String]) -> Bool {
    for (key, value) in fields {
      switch key {
      case "proposal", "accountId", "after", "selected":
        if UUID(uuidString: value) == nil { return false }
      case "throughSequence", "before":
        if !sequence(value) { return false }
      case "from", "until":
        if !day(value) { return false }
      default: break
      }
    }
    return (fields["from"] ?? "") <= (fields["until"] ?? "9999-12-31")
  }
}
