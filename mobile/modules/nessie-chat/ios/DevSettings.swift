import Foundation

/// One day's hours: from `start` to a later `end` the same day, as "HH:MM".
struct DevDayHours: Equatable {
  var start: String
  var end: String
}

/// A week of hours in one time zone. A day with no entry has no hours.
struct DevWeekHours: Equatable {
  static let days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
  var timeZone: String
  var hours: [String: DevDayHours]

  init(_ value: ChatValue) {
    timeZone = value["timeZone"].text
    hours = [:]
    for day in Self.days where value["days"][day] != .null {
      hours[day] = DevDayHours(start: value["days"][day]["start"].text, end: value["days"][day]["end"].text)
    }
  }

  /// Monday to Friday, 09:00 to 17:00, in this device's zone: what a new schedule starts with.
  init() {
    timeZone = TimeZone.current.identifier
    hours = Dictionary(uniqueKeysWithValues: Self.days.prefix(5).map { ($0, DevDayHours(start: "09:00", end: "17:00")) })
  }

  /// The server takes a schedule with at least one day, each ending after it starts.
  var valid: Bool { !hours.isEmpty && hours.values.allSatisfy { $0.start < $0.end } }

  var json: [String: Any] {
    var days: [String: Any] = [:]
    for day in Self.days {
      days[day] = hours[day].map { ["start": $0.start, "end": $0.end] as Any } ?? NSNull()
    }
    return ["timeZone": timeZone, "days": days]
  }
}

/// One use of a machine: on or off, and when. `any` is any time; `within` is inside
/// the hours; `outside` is every other time.
struct DevUseSetting: Equatable {
  var enabled: Bool
  var mode: String
  var week: DevWeekHours?

  init(_ value: ChatValue) {
    enabled = value["enabled"].yes
    let hours = value["hours"]
    mode = hours == .null ? "any" : hours["mode"].text
    week = hours == .null ? nil : DevWeekHours(hours["hours"])
  }

  var valid: Bool { mode == "any" || week?.valid == true }

  var json: [String: Any] {
    let hours: Any = mode == "any" ? NSNull() : ["mode": mode, "hours": week?.json ?? [:]] as [String: Any]
    return ["enabled": enabled, "hours": hours]
  }
}

/// What a machine's owner (or a team admin, for a team machine) decides.
struct DevSettings: Equatable {
  static let maxSessionsLimit = 64
  var kind: String
  var sessions: DevUseSetting
  var builds: DevUseSetting
  var maxSessions: Int
  var lendToTeam: Bool

  init(_ value: ChatValue) {
    kind = value["kind"].text
    sessions = DevUseSetting(value["sessions"])
    builds = DevUseSetting(value["builds"])
    maxSessions = value["maxSessions"].count
    lendToTeam = value["lendToTeam"].yes
  }

  var valid: Bool {
    sessions.valid && builds.valid && (1...Self.maxSessionsLimit).contains(maxSessions)
  }
}

/// Times of day as the pickers need them: a date on a fixed day, read in one fixed zone.
enum DevClock {
  static let zone = TimeZone(identifier: "UTC") ?? .gmt
  private static let calendar: Calendar = {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = zone
    return calendar
  }()

  static func date(_ time: String) -> Date {
    let parts = time.split(separator: ":").compactMap { Int($0) }
    let components = DateComponents(
      year: 2026, month: 1, day: 5, hour: parts.first ?? 9, minute: parts.count > 1 ? parts[1] : 0)
    return calendar.date(from: components) ?? Date(timeIntervalSince1970: 0)
  }

  static func time(_ date: Date) -> String {
    let parts = calendar.dateComponents([.hour, .minute], from: date)
    return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
  }
}
