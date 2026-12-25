import Foundation

struct CashPlanAddress {
  static let root = "/finance/live/cash/"
  let area: String
  let id: String?
  let edit: String?
  var template: Bool { area == "templates" }
  var path: String { Self.root + area + (id.map { "/" + $0 } ?? "") }

  init?(path: String, params: [String: String]) {
    guard path.hasPrefix(Self.root) else { return nil }
    let parts = path.dropFirst(Self.root.count).components(separatedBy: "/edit/")
    let segments = parts[0].components(separatedBy: "/")
    guard parts.count <= 2, segments.count <= 2, ["templates", "schedules"].contains(segments[0]),
      (params["search"] ?? "").utf16.count <= 160 else { return nil }
    area = segments[0]
    id = segments.count == 2 ? segments[1].lowercased() : nil
    edit = parts.count == 2 ? parts[1] : nil
    if let id, UUID(uuidString: id) == nil { return nil }
    for (name, value) in params {
      if ["page", "search", "entityId"].contains(name) { continue }
      guard !template, name == "account" || (name == "proposal" && id != nil), UUID(uuidString: value) != nil
      else { return nil }
    }
    if let edit, !possible.contains(edit) { return nil }
  }

  private var possible: [String] {
    if id == nil { return [template ? "createTemplate" : "schedule"] }
    if template { return ["use", "editTemplate", "archiveTemplate"] }
    return ["postScheduled", "editSchedule", "pauseSchedule", "resumeSchedule", "skipSchedule", "stopSchedule"]
  }

  func actions(_ row: ChatValue, write: Bool) -> [String] {
    guard write else { return [] }
    if id == nil { return possible }
    if template {
      if row["archived"].yes { return [] }
      return row["template"]["unavailable"].yes ? possible.filter { $0 != "use" } : possible
    }
    guard case .string(let date) = row["nextDate"] else { return [] }
    let details = row["schedule"]
    switch details["state"].text {
    case "paused": return ["resumeSchedule", "editSchedule", "stopSchedule"]
    case "active":
      let active = ["editSchedule", "pauseSchedule", "skipSchedule", "stopSchedule"]
      return date <= details["today"].text ? ["postScheduled"] + active : active
    default: return []
    }
  }
}

struct CashCadence: Equatable {
  static let units = ["day", "week", "month", "year"]
  var unit = "month"
  var interval = "1"
  var shortMonth = "lastDay"
  var zone = "UTC"
  var end = "never"
  var until = ""
  var count = ""

  init(_ row: ChatValue = .null) {
    guard row["schedule"] != .null else { return }
    let saved = row["schedule"]
    unit = row["unit"].text
    interval = String(row["interval"].count)
    shortMonth = saved["shortMonth"].text
    zone = saved["timeZone"].text
    until = saved["endsOn"].text
    count = saved["remaining"] == .null ? "" : String(saved["remaining"].count)
    end = !until.isEmpty ? "date" : !count.isEmpty ? "count" : "never"
  }

  func command(date: String) -> [String: Any]? {
    guard let step = Int(interval), (1...365).contains(step), LedgerAddress.day(date),
      TimeZone(identifier: zone) != nil, Self.units.contains(unit) else { return nil }
    var fields: [String: Any] = ["unit": unit, "interval": step, "shortMonth": shortMonth, "timeZone": zone,
                                 "endsOn": NSNull(), "count": NSNull()]
    if end == "date" {
      guard LedgerAddress.day(until), until >= date else { return nil }
      fields["endsOn"] = until
    } else if end == "count" {
      guard let total = Int(count), (1...10_000).contains(total) else { return nil }
      fields["count"] = total
    }
    return fields
  }

  func preview(_ date: String, original: ChatValue) -> [String] {
    guard command(date: date) != nil, let step = Int(interval) else { return [] }
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(secondsFromGMT: 0) ?? .gmt
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.calendar = calendar
    format.timeZone = calendar.timeZone
    format.dateFormat = "yyyy-MM-dd"
    let same = date == original["nextDate"].text && unit == original["unit"].text
    let start = same ? original["schedule"]["startsOn"].text : date
    guard let anchor = Int(start.suffix(2)), var next = format.date(from: date) else { return [] }
    var dates = [String]()
    let limit = end == "count" ? min(Int(count) ?? 0, 3) : 3
    while dates.count < limit && calendar.component(.year, from: next) <= 9999 {
      let current = format.string(from: next)
      if end == "date" && current > until { break }
      dates.append(current)
      guard let advanced = advance(next, calendar, step: step, anchor: anchor) else { break }
      next = advanced
    }
    return dates
  }

  private func advance(_ current: Date, _ calendar: Calendar, step: Int, anchor: Int) -> Date? {
    if unit == "day" || unit == "week" {
      return calendar.date(byAdding: .day, value: step * (unit == "week" ? 7 : 1), to: current)
    }
    let months = step * (unit == "year" ? 12 : 1)
    var first = calendar.dateInterval(of: .month, for: current)?.start
    while let value = first, let next = calendar.date(byAdding: .month, value: months, to: value),
      calendar.component(.year, from: next) <= 9999, let days = calendar.range(of: .day, in: .month, for: next)?.count {
      if days >= anchor || shortMonth == "lastDay" {
        return calendar.date(byAdding: .day, value: min(anchor, days) - 1, to: next)
      }
      first = next
    }
    return nil
  }
}
