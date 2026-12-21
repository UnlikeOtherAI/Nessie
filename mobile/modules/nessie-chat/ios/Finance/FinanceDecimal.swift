import Foundation

let financeCurrencies = ["GBP", "EUR", "USD", "CZK", "JPY", "KWD", "PLN", "HUF", "RON", "DKK", "SEK", "BGN"]
let financeScales = Dictionary(uniqueKeysWithValues: financeCurrencies.map {
  ($0, $0 == "JPY" ? 0 : $0 == "KWD" ? 3 : 2)
})

func financeDecimal(_ raw: String, scale: Int, signed: Bool = false) -> String? {
  let value = raw.replacingOccurrences(of: ",", with: ".")
  let digits = value.hasPrefix("-") && signed ? String(value.dropFirst()) : value
  let parts = digits.split(separator: ".", omittingEmptySubsequences: false)
  guard parts.count <= 2, let whole = parts.first, (1...18).contains(whole.count),
    whole.count == 1 || !whole.hasPrefix("0"), parts.count == 1 || (!parts[1].isEmpty && parts[1].count <= scale),
    parts.allSatisfy({ $0.allSatisfy { "0123456789".contains($0) } }),
    !value.hasPrefix("-") || digits.contains(where: { "123456789".contains($0) })
  else { return nil }
  return value
}

func timeHours(_ normal: String, extras: [String: String]) -> [String: Any]? {
  guard let base = financeDecimal(normal.isEmpty ? "0" : normal, scale: 2),
    var total = Decimal(string: base) else { return nil }
  var rows: [[String: String]] = []
  for (kind, value) in extras.sorted(by: { $0.key < $1.key }) where !value.isEmpty {
    guard let hours = financeDecimal(value, scale: 2), let number = Decimal(string: hours) else { return nil }
    total += number
    if number > 0 { rows.append(["kind": kind, "hours": hours]) }
  }
  guard total <= 24, rows.count <= 12 else { return nil }
  return ["normalHours": base, "extraHours": rows]
}
