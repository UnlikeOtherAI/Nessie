import Foundation

struct RateSelection: Equatable {
  static let timezones = ["UTC", "Europe/London", "Europe/Prague"]
  static let days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  var from: String
  var target: String
  var date: String

  init(_ fields: [String: String]) {
    from = fields["rateFrom"] ?? ""
    target = fields["rateTo"] ?? ""
    date = fields["rateDate"] ?? ""
  }

  init(_ record: ChatValue) {
    from = record["from"].text
    target = record["to"].text
    date = record["date"].text
  }

  static func valid(_ fields: [String: String]) -> Bool {
    let page = fields["ratePage"] ?? "1"
    guard let number = Int(page), String(number) == page, (1...1_000_000).contains(number),
      fields["rateDate"].map(LedgerAddress.day) ?? true else { return false }
    return ["rateFrom", "rateTo"].compactMap { fields[$0] }.allSatisfy(financeCurrencies.contains)
  }

  var fields: [String: String] { ["from": from, "to": target, "date": date] }

  var ready: Bool {
    financeCurrencies.contains(from) && financeCurrencies.contains(target) && LedgerAddress.day(date)
  }

  func conversion(_ input: String) -> [String: Any]? {
    guard ready, let scale = financeScales[from], let amount = financeDecimal(input, scale: scale, signed: true)
    else { return nil }
    return ["money": ["currency": from, "amount": amount], "to": target, "date": date]
  }

  func command(_ value: String, source: String, previous: ChatValue) -> [String: Any]? {
    let origin = source.trimmingCharacters(in: .whitespacesAndNewlines)
    guard ready, from != target, (1...240).contains(origin.utf16.count),
      let rate = financeDecimal(value, scale: 12), rate.prefix(while: { $0 != "." }).count <= 10,
      rate.contains(where: { "123456789".contains($0) }) else { return nil }
    var command: [String: Any] = fields
    command["action"] = "rate"
    command["source"] = origin
    command["rate"] = rate
    if previous == .null {
      command["expectedRateId"] = NSNull()
    } else {
      guard self == RateSelection(previous), UUID(uuidString: previous.id) != nil else { return nil }
      command["expectedRateId"] = previous.id
    }
    return command
  }
}
