import Foundation

struct LedgerLine: Identifiable, Equatable {
  static func == (left: Self, right: Self) -> Bool {
    (left.account, left.side, left.amount) == (right.account, right.side, right.amount)
  }
  let id = UUID()
  var account = ""
  var side = "debit"
  var amount = ""
}

func ledgerText(_ value: String) -> String? {
  let text = value.trimmingCharacters(in: .whitespacesAndNewlines)
  return (1...240).contains(text.utf16.count) ? text : nil
}

struct LedgerPosting: Equatable {
  var kind = "manual"
  var date: String
  var memo: String
  var lines: [LedgerLine]
  var priorReason = ""
  var alias = ""
  var separateReason = ""

  init(today: String, source: ChatValue = .null) {
    date = today
    memo = source["label"].text
    let amount = source["postingAmount"].text
    lines = [LedgerLine(amount: amount), LedgerLine(side: "credit", amount: amount)]
  }

  func entries(accounts: Set<String>, currency: String, expected: String) -> [[String: String]]? {
    guard let scale = financeScales[currency], (2...100).contains(lines.count) else { return nil }
    var debit: Decimal = 0
    var credit: Decimal = 0
    var records = [[String: String]]()
    for line in lines {
      guard accounts.contains(line.account), ["debit", "credit"].contains(line.side),
        let amount = financeDecimal(line.amount, scale: scale),
        let value = Decimal(string: amount), value > 0 else { return nil }
      if line.side == "debit" { debit += value } else { credit += value }
      records.append(["accountId": line.account, "side": line.side, "amount": amount])
    }
    guard debit == credit, expected.isEmpty || Decimal(string: expected) == debit else { return nil }
    return records
  }

  func command(_ workspace: ChatValue, source: ChatValue, matches: [ChatValue]) -> [String: Any]? {
    let book = workspace["book"]
    let prior = source != .null && source["date"].text <= book["closedThrough"].text
    let effective = prior || source == .null ? date : source["date"].text
    let journalKind = source == .null ? kind : prior ? "adjustment" : "manual"
    guard workspace["canWrite"].yes, let description = ledgerText(memo), LedgerAddress.day(effective),
      effective >= book["opensOn"].text, effective > book["closedThrough"].text,
      journalKind != "opening" || effective == book["opensOn"].text,
      let rows = entries(accounts: Set(workspace["accounts"].items.map(\.id)), currency: book["currency"].text,
                         expected: source["postingAmount"].text) else { return nil }
    var command: [String: Any] = ["action": "post", "kind": journalKind, "date": effective,
                                  "memo": description, "lines": rows]
    if source != .null {
      guard source["journalId"] == .null, !source["postingAmount"].text.isEmpty else { return nil }
      var detail: [String: Any] = ["primary": reference(source)]
      if source["rate"] != .null { detail["rateId"] = source["rate"].id }
      if prior {
        guard let reason = ledgerText(priorReason) else { return nil }
        detail["priorPeriod"] = ["sourceDate": source["date"].text, "reason": reason]
      }
      if alias == "separate" {
        guard let reason = ledgerText(separateReason) else { return nil }
        detail["distinctReason"] = reason
      } else if !alias.isEmpty {
        guard let row = matches.first(where: { $0["ref"].id == alias && $0["journalId"] == .null }) else { return nil }
        detail["aliases"] = [reference(row)]
      } else if !matches.isEmpty { return nil }
      command["source"] = detail
    }
    return command
  }

  private func reference(_ row: ChatValue) -> [String: String] {
    ["kind": row["ref"]["kind"].text, "id": row["ref"].id]
  }
}
