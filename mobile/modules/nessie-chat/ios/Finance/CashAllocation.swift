import Foundation

struct CashPart: Identifiable, Equatable {
  static func == (left: Self, right: Self) -> Bool { left.category == right.category && left.amount == right.amount }
  let id = UUID()
  var category: String
  var amount: String
}

struct CashAllocation: Equatable {
  let revision: Int
  var splits: [CashPart]
  var tags: [String]
  var used: Set<String> { Set(splits.map(\.category)) }

  init(_ row: ChatValue) {
    revision = row["revision"].count
    splits = row["splits"].items.map { CashPart(category: $0["categoryId"].text, amount: $0["amount"].text) }
    tags = row["tags"].items.map(\.id)
  }

  func command(_ data: ChatValue) -> [String: Any]? {
    let money = data["money"]
    let labels = data["labels"].items
    guard data["write"].yes, revision == data["current"]["revision"].count,
      used.count == splits.count, splits.count <= 20, tags.count <= 30, Set(tags).count == tags.count,
      splits.isEmpty || !data["transfer"].yes, let scale = financeScales[money["currency"].text],
      let target = Decimal(string: money["amount"].text),
      used.isSubset(of: labels.filter { $0["group"].text == "category" }.map(\.id)),
      Set(tags).isSubset(of: labels.filter { $0["group"].text == "tag" }.map(\.id))
    else { return nil }
    var total = Decimal.zero
    var parts = [[String: String]]()
    for part in splits {
      guard let raw = financeDecimal(part.amount, scale: scale, signed: true), let value = Decimal(string: raw),
        value != 0, (value > 0) == (target > 0) else { return nil }
      parts.append(["categoryId": part.category, "amount": raw])
      total += value
    }
    guard splits.isEmpty || total == target else { return nil }
    return ["expectedRevision": revision, "splits": parts, "tagIds": tags]
  }
}
