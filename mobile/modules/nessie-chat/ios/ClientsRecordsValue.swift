import Foundation

/// A CRM value in a person's words. Composite values keep a fixed member order, because the decoded object has none.
private let recordsMemberOrder = [
  "first", "middle", "last", "full", "line1", "line2", "city", "postal", "region", "country", "lat", "lng",
  "amount", "currency", "objectId", "recordId"
]

private func recordsMembers(_ object: [String: ChatValue]) -> [(key: String, value: ChatValue)] {
  object.filter { $0.value != .null }.sorted { left, right in
    let a = recordsMemberOrder.firstIndex(of: left.key) ?? recordsMemberOrder.count
    let b = recordsMemberOrder.firstIndex(of: right.key) ?? recordsMemberOrder.count
    return a == b ? left.key < right.key : a < b
  }
}

func recordsMemberLabel(_ key: String) -> String {
  let path = "profiles.members." + key
  let label = recordsText(path)
  return label == path ? key : label
}

func recordsNumber(_ value: Double) -> String { NSNumber(value: value).stringValue }

/// One line, for rows and titles.
func recordsInline(_ value: ChatValue) -> String {
  switch value {
  case .null: return ""
  case .string(let text): return text
  case .flag(let flag): return recordsText(flag ? "yes" : "no")
  case .number(let number): return recordsNumber(number)
  case .array(let items): return items.map(recordsInline).filter { !$0.isEmpty }.joined(separator: ", ")
  case .object(let object):
    if !value.label.isEmpty { return value.label }
    if value["weekly"] != .null { return recordsHoursText(value) }
    let parts = recordsMembers(object).map { recordsInline($0.value) }.filter { !$0.isEmpty }
    let spaced = object["amount"] != nil || object["first"] != nil || object["last"] != nil
    return parts.joined(separator: spaced ? " " : ", ")
  }
}

/// The whole value, one member to a line, for a record's details and locked fields.
func recordsReadable(_ value: ChatValue, field: ChatValue = .null, depth: Int = 0) -> String {
  if value == .null { return depth == 0 ? "" : recordsText("fields.emptyValue") }
  if case .array(let items) = value {
    let lines = items.map { recordsReadable($0, field: field, depth: depth + 1) }
    let block = lines.contains { $0.contains("\n") }
    return lines.joined(separator: block ? "\n\n" : ", ")
  }
  if let option = field["options"].items.first(where: { $0["value"] == value }) { return option.label }
  switch field["type"].text {
  case "date":
    return recordsDateText(value.text, time: false)
  case "datetime":
    return recordsDateText(value.text, time: true)
  default:
    break
  }
  guard case .object(let object) = value else { return recordsInline(value) }
  if value["weekly"] != .null { return recordsHoursText(value) }
  if !value.label.isEmpty { return value.label }
  if object["first"] != nil || object["last"] != nil { return recordsInline(value) }
  if depth >= 6 { return recordsText("profiles.nestedValue") }
  return recordsMembers(object).map { member in
    let text = recordsReadable(member.value, depth: depth + 1)
    let gap = text.contains("\n") ? "\n" : " "
    return recordsMemberLabel(member.key) + ":" + gap + text
  }.joined(separator: "\n")
}

func recordsDateText(_ raw: String, time: Bool) -> String {
  if !time {
    let parser = DateFormatter()
    parser.locale = Locale(identifier: "en_US_POSIX")
    parser.timeZone = TimeZone(identifier: "UTC")
    parser.dateFormat = "yyyy-MM-dd"
    guard let date = parser.date(from: String(raw.prefix(10))) else { return raw }
    var style = Date.FormatStyle(date: .abbreviated, time: .omitted)
    style.timeZone = TimeZone(identifier: "UTC") ?? .current
    return date.formatted(style)
  }
  let precise = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
  guard let date = (try? Date(raw, strategy: .iso8601)) ?? (try? Date(raw, strategy: precise)) else { return raw }
  return date.formatted(date: .abbreviated, time: .shortened)
}

private func recordsClock(_ minute: Int) -> String {
  String(format: "%02d:%02d", (minute % 1440) / 60, minute % 60)
}

private func recordsDayText(_ day: ChatValue) -> String {
  let state = day["state"].text
  guard state == "intervals" else { return recordsText("profiles.hours." + (state.isEmpty ? "unknown" : state)) }
  return day["intervals"].items.map { interval in
    let overnight = interval["endDayOffset"].count > 0 || interval["end"].count == 1440
    return recordsClock(interval["start"].count) + "–" + recordsClock(interval["end"].count)
      + (overnight ? " (" + recordsText("profiles.hours.nextDay") + ")" : "")
  }.joined(separator: ", ")
}

func recordsHoursText(_ value: ChatValue) -> String {
  var lines = [recordsText("profiles.hours.timeZone") + ": " + value["timeZone"].text]
  lines += ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map {
    recordsText("profiles.hours.days." + $0) + ": " + recordsDayText(value["weekly"][$0])
  }
  lines += value["exceptions"].items.map {
    recordsDateText($0["date"].text, time: false) + ": " + recordsDayText($0["hours"])
  }
  return lines.joined(separator: "\n")
}
