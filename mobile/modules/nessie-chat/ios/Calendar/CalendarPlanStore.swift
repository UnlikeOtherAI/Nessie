import NessieUI
import SwiftUI

enum PlanAPI {
  static let calendars = "/api/v1/comms/calendars"
  static let things = "/api/v1/comms/calendar"
  static let schedule = things + "/schedule"

  static func event(_ id: String) -> String { calendars + "/events/" + ClientsLink.segment(id) }

  static func schedule(_ range: Range<Date>) -> String { ClientsLink.api(schedule, query(range)) }

  /// The team's week as this reader is shown it; `people` narrows it to one person.
  static func week(_ range: Range<Date>, people: String? = nil) -> String {
    ClientsLink.api(things + "/team-week", query(range).merging(["people": people]) { $1 })
  }

  static func linked(_ key: String, _ value: String, past: Bool = false, limit: Int = 10) -> String {
    ClientsLink.api(things + "/linked", [key: value, "when": past ? "past" : "ahead", "limit": String(limit)])
  }

  private static func query(_ range: Range<Date>) -> [String: String?] {
    ["from": range.lowerBound.ISO8601Format(), "to": range.upperBound.ISO8601Format()]
  }

  /// The plan of today, for what it is made of: people, crews, places, vehicles, and whether the reader plans.
  static func setUp(_ now: Date) -> String {
    let today = ClientsCalendarClock.local.startOfDay(for: now)
    return schedule(ClientsCalendarClock.dayRange(today))
  }
}

/// What a calendar page read, and what it is doing. A read that fails later leaves what is on screen; one that
/// says the reader may no longer see it takes it away. Every change says how it went and has the page read again.
///
/// The shell ends a page's session and hands it another whenever its address changes, which other days on the same
/// page do. The store outlives that, so it is given each session as it comes and asks nothing with one that is over.
@MainActor
final class PlanStore: ObservableObject {
  @Published private var values: [String: ChatValue] = [:]
  @Published private var failures: [String: Int] = [:]
  @Published private(set) var checkingAccounts = true
  @Published private(set) var busy: String?
  @Published var problem: String?
  /// The change tried last, so its problem is said beside it.
  private(set) var tried = ""
  @Published var toast: NessieToast?
  @Published var revision = 0
  private var startedHours = false

  private(set) var api: ChatAPI
  init(_ api: ChatAPI) { self.api = api }

  func bind(_ next: ChatAPI) { api = next }

  subscript(_ path: String) -> ChatValue? { values[path] }

  func failed(_ path: String) -> Bool { values[path] == nil && failures[path] != nil }
  /// The team does not open this to the reader, or it is not there any more.
  func gone(_ path: String) -> Bool { failures[path].map { [403, 404, 410].contains($0) } ?? false }

  func phase(_ path: String, failure: String = planText("error")) -> NessieLoadPhase<ChatValue> {
    if let value = values[path] { return .loaded(value) }
    return failures[path] == nil ? .loading : .failed(failure)
  }

  func load(_ paths: String?...) async {
    let api = self.api
    let asked = paths.compactMap { $0 }
    for path in asked where values[path] == nil {
      if let kept = api.cachedGet(path) { values[path] = kept }
    }
    await withTaskGroup(of: Void.self) { group in
      for path in asked { group.addTask { await self.read(path, api) } }
    }
  }

  private func read(_ path: String, _ api: ChatAPI) async {
    if path == PlanAPI.calendars { checkingAccounts = true }
    defer {
      if path == PlanAPI.calendars, !Task.isCancelled, api.isActive { checkingAccounts = false }
    }
    do {
      let value = try await api.get(path, forceNetwork: true)
      guard !Task.isCancelled, api.isActive else { return }
      if values[path] != value { values[path] = value }
      failures[path] = nil
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failures[path] = (error as? ChatFailure)?.status ?? 0
      // A cached empty directory cannot justify offering a personal calendar after a failed refresh.
      if gone(path) || path == PlanAPI.calendars { values[path] = nil }
    }
  }

  /// The usual hours for a reader the week shows without any, so the first days they see are working ones. Not asked
  /// again until the page opens again, whatever came of it.
  func startHours(_ week: String) async {
    guard !startedHours, let read = values[week], ClientsCalendarHours.areMissing(in: read) else { return }
    startedHours = true
    let api = self.api
    if let settings = try? await api.get(ClientsCalendarHours.path([ClientsCalendarHours.key]), forceNetwork: true),
      await ClientsCalendarHours.startUsual(settings, api: api) {
      revision += 1
    } else if Task.isCancelled {
      startedHours = false
    }
  }

  /// One change at a time. `said` is told once it is done; a failure is said by the page, or by the sheet it is in.
  /// `again` is whether what it did changed what the page read.
  func run(_ name: String, again: Bool = true, _ work: @escaping @MainActor () async throws -> String?) {
    guard busy == nil else { return }
    busy = name
    tried = name
    problem = nil
    Task {
      do {
        let said = try await work()
        busy = nil
        if let said { toast = NessieToast(said) }
        if again { revision += 1 }
      } catch {
        busy = nil
        problem = planText("problem.failed")
      }
    }
  }
}

/// What work being written down would run into, asked while there is still time to change it. Nothing is saved.
@MainActor
final class PlanTrial: ObservableObject {
  private static let pause = Duration.milliseconds(500)

  @Published private(set) var checks: [ChatValue] = []
  /// The events the checks name.
  private(set) var events: [ChatValue] = []

  /// Asks once the person has stopped for a moment. What was found before stays until there is an answer; one that
  /// fails says nothing, for the shift can be saved without it.
  func ask(_ asked: [String: ChatValue]?, answers: ChatValue, api: ChatAPI) async {
    guard let asked else {
      checks = []
      return
    }
    try? await Task.sleep(for: Self.pause)
    guard !Task.isCancelled else { return }
    let tried = try? await api.get(PlanAPI.schedule + "/try", "POST", asked.mapValues(\.json))
    guard !Task.isCancelled, api.isActive else { return }
    events = tried?["events"].items ?? []
    checks = CalendarPlan.listed(tried?["checks"].items ?? [])
    // People's own calendars answer in their own time, so they are asked after the plan has.
    let busy = await busy(asked, answers: answers, api: api)
    guard !Task.isCancelled, api.isActive, !busy.isEmpty else { return }
    checks += busy
  }

  private func busy(_ asked: [String: ChatValue], answers: ChatValue, api: ChatAPI) async -> [ChatValue] {
    let work = ChatValue.object(asked.merging(["id": asked["eventId"] ?? .string("new"), "answers": answers]) { $1 })
    let people = CalendarPlan.people(on: work)
    guard let span = ClientsCalendarClock.range(work), !work["allDay"].yes, work["everyone"].yes || !people.isEmpty,
      let week = try? await api.get(PlanAPI.week(
        span, people: work["everyone"].yes ? nil : people.joined(separator: ","))) else { return [] }
    let rows = week["people"].items
    return CalendarPlan.busyChecks([work], everyone: rows.map { $0["userId"].text }, week: rows)
  }
}

private struct PlanTaskKey<ID: Equatable>: Equatable {
  let grant: ClientsGrant
  let id: ID
}

extension View {
  /// What a part of the calendar asks for, asked again when it is about something else or the page's session is new.
  func planTask<ID: Equatable>(
    _ api: ChatAPI, id: ID = 0, _ work: @escaping @MainActor () async -> Void
  ) -> some View {
    task(id: PlanTaskKey(grant: ClientsGrant(api), id: id)) { await work() }
  }

  /// Every page of the calendar reads itself again when something changes, and when the reader comes back to it.
  /// `api` is the page's session as it is now.
  func planFresh(
    _ store: PlanStore, api: ChatAPI, key: String, load: @escaping @MainActor () async -> Void
  ) -> some View {
    onChange(of: ObjectIdentifier(api), initial: true) { store.bind(api) }
      .planTask(api, id: key + "#" + String(store.revision)) {
        store.bind(api)
        await load()
      }
      .modifier(ClientsInboxLive(api: api, key: "calendar:" + key, interval: 120, events: ["directory.updated"]) {
        store.bind(api)
        await load()
      })
      .nessieToast(Binding(get: { store.toast }, set: { store.toast = $0 }))
  }
}
