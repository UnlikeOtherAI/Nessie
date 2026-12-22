import Foundation

struct PayrollAmount: Equatable {
  let kind: String
  let label: String
  var value: Decimal

  static func number(_ text: String) -> Decimal? {
    guard financeDecimal(text, scale: 3, signed: true) == text else { return nil }
    return Decimal(string: text, locale: Locale(identifier: "en_US_POSIX"))
  }

  /// Keep visible rows in provider order. A label can occur on both sides of a payslip.
  static func totals(_ rows: [ChatValue]) -> [Self]? {
    var groups = [Self]()
    var indices = [String: [String: Int]]()
    func add(_ kind: String, _ name: String, _ amount: Decimal) {
      if let index = indices[kind]?[name] {
        groups[index].value += amount
      } else {
        indices[kind, default: [:]][name] = groups.count
        groups.append(Self(kind: kind, label: name, value: amount))
      }
    }
    for row in rows {
      guard let gross = number(row["gross"].text), let net = number(row["net"].text),
        let liability = number(row["employerLiability"].text),
        case .array(let lines) = row["lines"], !lines.isEmpty else { return nil }
      add("gross", "", gross)
      for line in lines {
        let kind = line["kind"].text
        guard let amount = number(line["amount"].text), !line["label"].text.isEmpty,
          ["earning", "deduction", "employerLiability"].contains(kind) else { return nil }
        if kind != "earning" { add(kind, line["label"].text, amount) }
      }
      add("net", "", net)
      add("employerCost", "", gross + liability)
    }
    return groups
  }

  static func direction(_ entry: ChatValue) -> String {
    guard let net = number(entry["net"].text), net != 0 else { return "paymentNone" }
    return net < 0 ? "paymentRecovery" : "paymentDue"
  }
}
