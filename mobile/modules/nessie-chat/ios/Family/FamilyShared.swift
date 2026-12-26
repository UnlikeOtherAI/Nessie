import Foundation
import NessieFamilyUI
import NessieUI

/// Localized text from `Family.xcstrings` with `{{placeholder}}` substitution. The catalogue is
/// built from the family web section's own wording (`node interface/family-strings.mjs`).
func familyText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "Family")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

/// A counted line (`key_one`, `key_few`, `key_other`), in the reader's language.
func familyCount(_ key: String, _ count: Int, _ values: [String: String] = [:]) -> String {
  let language = chatLocale().language.languageCode?.identifier ?? "en"
  let form = count == 1 ? "one" : language == "cs" && (2...4).contains(count) ? "few" : "other"
  var filled = values
  filled["count"] = String(count)
  let text = familyText(key + "_" + form, filled)
  return text == key + "_" + form ? familyText(key + "_other", filled) : text
}

/// Names as a sentence says them: "Sarah, Tom and Jo".
func familyList(_ names: [String]) -> String {
  let list = ListFormatter()
  list.locale = chatLocale()
  return list.string(from: names) ?? names.joined(separator: familyText("chat.listSeparator"))
}

func familyDetails(_ parts: String?...) -> String? {
  let line = parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
  return line.isEmpty ? nil : line
}

extension ChatValue {
  /// A JSON number as it was sent, fractions included (a board position is not always whole).
  var familyNumber: Double? {
    if case .number(let value) = self { return value }
    return nil
  }
}

/// Local days and instants as the family screens read and write them. A day's item with no
/// time is local midnight, the rule the web Lists and Calendar share.
enum FamilyDay {
  static var calendar: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.locale = chatLocale()
    calendar.firstWeekday = 2
    return calendar
  }

  private static let fractional: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
  }()

  private static let whole = ISO8601DateFormatter()

  /// An instant the server sent (`2026-12-24T09:30:00.000Z`).
  static func instant(_ text: String) -> Date? {
    guard !text.isEmpty else { return nil }
    return fractional.date(from: text) ?? whole.date(from: text)
  }

  static func iso(_ date: Date) -> String { fractional.string(from: date) }

  static func startOfDay(_ date: Date) -> Date { calendar.startOfDay(for: date) }

  static func adding(days: Int, to date: Date) -> Date {
    calendar.date(byAdding: .day, value: days, to: date) ?? date
  }

  /// `YYYY-MM-DD` of a local day.
  static func key(_ date: Date) -> String {
    let parts = calendar.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
  }

  /// Local midnight of a `YYYY-MM-DD` day; nil for anything else.
  static func date(of key: String) -> Date? {
    let fields = key.split(separator: "-", omittingEmptySubsequences: false)
    guard fields.count == 3, fields[0].count == 4, fields[1].count == 2, fields[2].count == 2,
      let year = Int(fields[0]), let month = Int(fields[1]), let day = Int(fields[2]),
      key.allSatisfy({ $0.isASCII && ($0.isNumber || $0 == "-") })
    else { return nil }
    var parts = DateComponents()
    parts.year = year
    parts.month = month
    parts.day = day
    guard let date = calendar.date(from: parts), Self.key(date) == key else { return nil }
    return date
  }

  static func isMidnight(_ date: Date) -> Bool {
    let parts = calendar.dateComponents([.hour, .minute], from: date)
    return parts.hour == 0 && parts.minute == 0
  }

  /// A local day with the hours and minutes of another instant.
  static func joining(day: Date, time: Date) -> Date {
    let clock = calendar.dateComponents([.hour, .minute], from: time)
    return calendar.date(
      bySettingHour: clock.hour ?? 0, minute: clock.minute ?? 0, second: 0, of: startOfDay(day)) ?? day
  }

  static func time(_ date: Date) -> String {
    date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: chatLocale()))
  }

  /// Whether a clock in this language has twelve hours: "5:00 PM".
  static var hasLongTimes: Bool {
    DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: chatLocale())?.contains("a") == true
  }

  /// A whole hour beside the day's grid: "17:00", or "5 PM".
  static func hour(_ date: Date) -> String {
    guard hasLongTimes else { return time(date) }
    return date.formatted(Date.FormatStyle(locale: chatLocale()).hour(.defaultDigits(amPM: .abbreviated)))
  }

  /// "Thu 24 Dec".
  static func shortDay(_ date: Date) -> String {
    date.formatted(Date.FormatStyle(locale: chatLocale()).weekday(.abbreviated).day().month(.abbreviated))
  }

  /// "Thursday 24 December".
  static func longDay(_ date: Date) -> String {
    date.formatted(Date.FormatStyle(locale: chatLocale()).weekday(.wide).day().month(.wide))
  }

  /// "Thu".
  static func weekday(_ date: Date) -> String {
    date.formatted(Date.FormatStyle(locale: chatLocale()).weekday(.abbreviated))
  }

  /// "24".
  static func dayNumber(_ date: Date) -> String { String(calendar.component(.day, from: date)) }

  /// "24 Dec".
  static func dayAndMonth(_ date: Date) -> String {
    date.formatted(Date.FormatStyle(locale: chatLocale()).day().month(.abbreviated))
  }
}

/// The signed-in person as the family screens need them (`GET /api/auth/me`).
struct FamilyViewer: Equatable {
  let userID: String
  /// An owner or admin of the family: a parent.
  let parent: Bool
  /// The person who made the family: its owner. Everybody else joined by invitation.
  let madeTheFamily: Bool
  let supervised: Bool
  /// The age band a parent recorded for a child (`under-6` … `16-17`); empty when none.
  let ageBand: String
  let teamID: String
  let teamName: String

  /// How the family is drawn for this person (`familyPresentation` in
  /// `admin/src/navigation/family-sections.ts`): the grown-ups' layout, a child's (8 to 12, or no
  /// age recorded) and a young child's (under 8). It never decides what the person may do.
  enum Presentation { case grownUp, child, young }

  var presentation: Presentation {
    guard supervised else { return .grownUp }
    switch ageBand {
    case "13-15", "16-17": return .grownUp
    case "under-6", "6-7": return .young
    default: return .child
    }
  }

  init(account: ChatValue, teamID: String, teamName: String) {
    userID = account["user"].id
    parent = account["user"]["roleIds"].items.contains { $0.text == "owner" || $0.text == "admin" }
    supervised = account["context"]["supervised"].yes
    madeTheFamily = !supervised && account["user"]["roleIds"].items.contains { $0.text == "owner" }
    ageBand = account["context"]["ageBand"].text
    self.teamID = teamID
    self.teamName = teamName
  }

  static func load(_ api: ChatAPI) async throws -> FamilyViewer {
    let account = try await api.get("/api/auth/me")
    let team = api.teams.first { $0.id == api.teamID }?.label ?? ""
    return FamilyViewer(account: account, teamID: api.teamID, teamName: team)
  }
}

/// The family's own project, found the way the web section finds it: the family chat is the
/// team's oldest live public room (`findTeamMainChat`), and it names the project.
enum FamilyHousehold {
  static func mainChat(_ channels: [ChatValue]) -> ChatValue? {
    channels.filter {
      $0["archivedAt"].text.isEmpty && $0["deletedAt"].text.isEmpty && $0["type"].text == "standard"
        && $0["visibility"].text == "public" && $0["systemChannelType"].text.isEmpty
        && $0["dashboardId"].text.isEmpty
    }.min { ($0["createdAt"].text, $0.id) < ($1["createdAt"].text, $1.id) }
  }

  /// Nil when the family has no chat yet, which is an answer and not a failure.
  static func projectID(_ api: ChatAPI) async throws -> String? {
    let channels = try await api.get("/api/v1/messaging/channels").items
    let project = mainChat(channels)?["projectId"].text ?? ""
    return project.isEmpty ? nil : project
  }
}

/// A family list is a board of the family's project; an item is a ticket on it, and ticking an
/// item moves it to the board's done column (`admin/src/family/lists/list-model.ts`).
struct FamilyList: Identifiable, Equatable {
  enum Kind { case shopping, toDo, other }

  let board: ChatValue
  let kind: Kind
  var id: String { board.id }
  var name: String { board["name"].text }
}

struct FamilyListItem: Identifiable, Equatable {
  let task: ChatValue
  var ticked: Bool
  var id: String { task.id }
  var title: String { task["title"].text }
}

enum FamilyLists {
  /// Shopping and To do first, found by the starting set's own rules and never by name (the
  /// family renames them): To do is the project's default board, Shopping its oldest other one.
  static func ordered(_ boards: [ChatValue]) -> [FamilyList] {
    let live = boards.filter { $0["archivedAt"].text.isEmpty }
    let dated = live.filter { !$0["createdAt"].text.isEmpty }
    let toDo = dated.first { $0["isDefault"].yes }
    let shopping = dated.filter { !$0["isDefault"].yes }
      .min { ($0["createdAt"].text, $0.id) < ($1["createdAt"].text, $1.id) }
    let rest = live.filter { $0.id != toDo?.id && $0.id != shopping?.id }
      .sorted { ($0["position"].familyNumber ?? 0) < ($1["position"].familyNumber ?? 0) }
    return (shopping.map { [FamilyList(board: $0, kind: .shopping)] } ?? [])
      + (toDo.map { [FamilyList(board: $0, kind: .toDo)] } ?? [])
      + rest.map { FamilyList(board: $0, kind: .other) }
  }

  /// The board's first open column and its first done column; nil when it has no done column.
  static func columns(_ board: ChatValue) -> (open: String, ticked: String)? {
    let columns = board["columns"].items
      .sorted { ($0["position"].familyNumber ?? 0) < ($1["position"].familyNumber ?? 0) }
    guard let ticked = columns.first(where: { $0["category"].text == "done" }),
      let open = columns.first(where: { $0["category"].text != "done" })
    else { return nil }
    return (open.id, ticked.id)
  }

  static func isTicked(_ task: ChatValue, board: ChatValue) -> Bool {
    if let column = board["columns"].items.first(where: { $0.id == task["columnId"].text }) {
      return column["category"].text == "done"
    }
    return task["status"].text == "done"
  }

  /// The board's live items; archived and cancelled ones are not on the list.
  static func items(_ tasks: [ChatValue], board: ChatValue) -> [FamilyListItem] {
    tasks.filter { $0["archivedAt"].text.isEmpty && $0["status"].text != "cancelled" }
      .map { FamilyListItem(task: $0, ticked: isTicked($0, board: board)) }
  }

  /// Open items in the list's own order (oldest first where the board has none), then ticked
  /// ones, most recently ticked first, each with any tap the server has not confirmed drawn.
  static func split(
    _ items: [FamilyListItem], pending: [String: Bool]
  ) -> (open: [FamilyListItem], ticked: [FamilyListItem]) {
    let drawn = items.map { item -> FamilyListItem in
      guard let asked = pending[item.id], asked != item.ticked else { return item }
      return FamilyListItem(task: item.task, ticked: asked)
    }
    let open = drawn.filter { !$0.ticked }.sorted {
      let left = $0.task["position"].familyNumber ?? .greatestFiniteMagnitude
      let right = $1.task["position"].familyNumber ?? .greatestFiniteMagnitude
      return left != right ? left < right : $0.task["createdAt"].text < $1.task["createdAt"].text
    }
    let ticked = drawn.filter(\.ticked).sorted { $0.task["updatedAt"].text > $1.task["updatedAt"].text }
    return (open, ticked)
  }

  /// Taps the server now agrees with, or whose item is gone, are settled.
  static func settled(_ pending: [String: Bool], items: [FamilyListItem]) -> [String: Bool] {
    let server = Dictionary(items.map { ($0.id, $0.ticked) }, uniquingKeysWith: { first, _ in first })
    return pending.filter { server[$0.key] != nil && server[$0.key] != $0.value }
  }

  /// An item's day as a person reads it: "Today", "Tomorrow, 16:00", "Thu 24 Dec".
  static func dayLine(_ task: ChatValue, now: Date) -> (text: String, overdue: Bool)? {
    guard let due = FamilyDay.instant(task["dueDate"].text) else { return nil }
    let days = FamilyDay.calendar.dateComponents(
      [.day], from: FamilyDay.startOfDay(now), to: FamilyDay.startOfDay(due)).day ?? 0
    let timed = !FamilyDay.isMidnight(due)
    let day: String
    switch days {
    case 0: day = familyText("lists.day.today")
    case 1: day = familyText("lists.day.tomorrow")
    case -1: day = familyText("lists.day.yesterday")
    default: day = FamilyDay.shortDay(due)
    }
    let text = timed ? familyText("lists.day.at", ["date": day, "time": FamilyDay.time(due)]) : day
    return (text, timed ? due < now : days < 0)
  }
}

/// Whom an item or a calendar entry can be for (`GET /api/v1/tasks/assignees`), the reader first.
struct FamilyPerson: Identifiable, Equatable {
  let id: String
  let name: String
  let isSelf: Bool
  let colour: FamPersonColour

  var disc: FamPerson { FamPerson(id: id, name: name, colour: colour) }

  static func roster(_ users: [ChatValue], viewer: String) -> [FamilyPerson] {
    let colours = FamilyColours.of(users)
    let people = users.map {
      FamilyPerson(
        id: $0.id, name: $0["displayName"].text, isSelf: $0.id == viewer, colour: colours[$0.id] ?? .family)
    }
    return people.filter(\.isSelf) + people.filter { !$0.isSelf }
  }
}

func familyTone(overdue: Bool) -> NessieTone { overdue ? .danger : .neutral }
