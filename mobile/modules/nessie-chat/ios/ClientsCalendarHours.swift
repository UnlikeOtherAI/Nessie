import Foundation

/// The person's own working week. It is stored alone, as wall-clock hours in their time zone;
/// the zone is a setting of its own, so the two never drift (packages/schemas/src/working-hours.ts).
enum ClientsCalendarHours {
  static let key = "person.workingHours"
  static let zoneKey = "clock.timeZone"
  static let settings = "/api/v1/workflows/settings/scoped"

  static func path(_ keys: [String]) -> String { settings + "?scope=user&keys=" + keys.joined(separator: ",") }
  static func setting(_ key: String, in reply: ChatValue) -> ChatValue {
    reply["settings"].items.first { $0["key"].text == key }?["value"] ?? .null
  }
  /// UTC is what the server keeps for somebody with no zone at any level.
  static func zone(in reply: ChatValue) -> String {
    let stored = setting(zoneKey, in: reply)["timeZone"].text
    return TimeZone(identifier: stored) == nil ? "UTC" : stored
  }
  /// The stored week in the person's zone, as the team's week draws everybody else's.
  static func own(in reply: ChatValue) -> ChatValue {
    let days = setting(key, in: reply)["days"]
    return days == .null ? .null : .object(["timeZone": .string(zone(in: reply)), "days": days])
  }
  static func save(_ key: String, _ value: Any, api: ChatAPI) async throws {
    try await api.get(settings + "/" + key, "PUT", ["scope": "user", "value": value, "locked": false])
  }

  static let usualDays = Dictionary(uniqueKeysWithValues: ClientsCalendarClock.weekdays.prefix(5).map {
    ($0, ["start": "09:00", "end": "17:00"])
  })
  /// Whether a week names the reader without any hours. The settings say whether they never set them.
  static func areMissing(in week: ChatValue) -> Bool {
    week["people"].items.contains { $0["self"].yes && $0["workingHours"] == .null }
  }
  /// A person who never set any hours gets the usual week on their first visit. Whether this visit stored it, so the
  /// page can say so. Nobody asked for this: a refusal is not told, and the hours can still be saved by hand.
  static func startUsual(_ settings: ChatValue, api: ChatAPI) async -> Bool {
    guard setting(key, in: settings) == .null else { return false }
    return (try? await save(key, week(usualDays), api: api)) != nil && api.isActive
  }
  static func week(_ days: [String: [String: String]]) -> [String: Any] {
    var values: [String: Any] = [:]
    for day in ClientsCalendarClock.weekdays { values[day] = days[day] as Any? ?? NSNull() }
    return ["days": values]
  }
}
