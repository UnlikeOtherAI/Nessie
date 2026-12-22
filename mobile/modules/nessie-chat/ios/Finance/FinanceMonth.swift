import Foundation

/// Months are business dates. No local midnight or device-specific calendar enters the period.
struct FinanceMonth: Equatable {
  let value: String
  let until: String
  let previous: String
  static let regions = "AT BE BG CY CZ DE DK EE ES FI FR GB GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK"
  var models: [String] {
    let countries = Self.regions.split(separator: " ").map { "accountant-" + $0.lowercased() }
    return ["internal"] + (value.hasPrefix("2026-") ? countries : [])
  }

  init?(_ value: String) {
    guard value.range(of: #"\A(?!0000)[0-9]{4}-(0[1-9]|1[0-2])\z"#, options: .regularExpression) != nil,
      let year = Int(value.prefix(4)), let month = Int(value.suffix(2)) else { return nil }
    self.value = value
    let leap = year.isMultiple(of: 4) && (!year.isMultiple(of: 100) || year.isMultiple(of: 400))
    let days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    until = value + "-" + String(days[month - 1])
    previous = String(format: "%04d-%02d", month == 1 ? year - 1 : year, month == 1 ? 12 : month - 1)
  }
}
