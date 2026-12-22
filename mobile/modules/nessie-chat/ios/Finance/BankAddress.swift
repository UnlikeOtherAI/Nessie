import Foundation

struct BankAddress {
  static let root = "/finance/live/cash/reconciliation"
  static let tabs = ["unmatched", "matched", "statements"]
  let params: [String: String]
  let record: String?
  let importing: Bool
  let tab: String
  let account: String?
  var statements: Bool { tab == "statements" }
  var page: Int { Int(params["page"] ?? "") ?? 1 }

  init?(path: String, params: [String: String]) {
    guard path == Self.root || path.hasPrefix(Self.root + "/") else { return nil }
    let suffix = String(path.dropFirst(Self.root.count + 1))
    tab = params["tab"] ?? "unmatched"
    account = params["account"]?.lowercased()
    importing = suffix == "import"
    record = path == Self.root || importing ? nil : suffix.lowercased()
    var allowed = ["tab", "account", "entityId"]
    if !importing { allowed.append("proposal") }
    if path == Self.root {
      allowed += ["page", "search"]
      if tab != "statements" { allowed.append("statement") }
    }
    let ids = [record, account, params["statement"], params["proposal"]]
    guard Self.tabs.contains(tab), ids.compactMap({ $0 }).allSatisfy({ UUID(uuidString: $0) != nil }),
      (params["search"] ?? "").utf16.count <= 160, params.keys.allSatisfy(allowed.contains) else { return nil }
    self.params = params
  }

  var filters: [String: String] {
    var fields = [String: String]()
    fields["accountId"] = account
    if let record, !statements {
      fields["lineId"] = record
      fields["lineHistoryPage"] = "1"
    } else {
      fields["statementView"] = tab
      fields["statementId"] = record ?? params["statement"]
      fields["search"] = params["search"]
    }
    return fields
  }
}

struct BankMatch {
  let line: ChatValue
  var selected = [ChatValue]()

  var previous: [ChatValue] { line["matchedEntries"].items }
  var total: Decimal { selected.reduce(Decimal.zero) { $0 + (Decimal(string: $1["amount"].text) ?? 0) } }
  var ready: Bool {
    let code = line["currency"].text
    return (1...20).contains(selected.count) && Set(selected.map(\.id)).count == selected.count
      && total == Decimal(string: line["amount"].text) && selected.allSatisfy {
        $0["currency"].text == code && Decimal(string: $0["amount"].text) != nil
      }
  }

  var command: [String: Any]? {
    guard !line["locked"].yes, previous.isEmpty ? ready : selected.isEmpty else { return nil }
    return ["action": "matchGroup", "lineId": line.id, "entryIds": selected.map(\.id),
            "expectedEntryIds": previous.map(\.id)]
  }
}
