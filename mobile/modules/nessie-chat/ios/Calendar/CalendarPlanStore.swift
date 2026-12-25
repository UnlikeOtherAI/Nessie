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
@MainActor
final class PlanStore: ObservableObject {
  @Published private var values: [String: ChatValue] = [:]
  @Published private var failures: [String: Int] = [:]
  @Published private(set) var busy: String?
  @Published var problem: String?
  @Published var toast: NessieToast?
  @Published var revision = 0

  let api: ChatAPI
  init(_ api: ChatAPI) { self.api = api }

  subscript(_ path: String) -> ChatValue? { values[path] }

  func failed(_ path: String) -> Bool { values[path] == nil && failures[path] != nil }
  /// The team does not open this to the reader, or it is not there any more.
  func gone(_ path: String) -> Bool { failures[path].map { [403, 404, 410].contains($0) } ?? false }

  func phase(_ path: String, failure: String = planText("error")) -> NessieLoadPhase<ChatValue> {
    if let value = values[path] { return .loaded(value) }
    return failures[path] == nil ? .loading : .failed(failure)
  }

  func load(_ paths: String?...) async {
    let asked = paths.compactMap { $0 }
    for path in asked where values[path] == nil {
      if let kept = api.cachedGet(path) { values[path] = kept }
    }
    await withTaskGroup(of: Void.self) { group in
      for path in asked { group.addTask { await self.read(path) } }
    }
  }

  private func read(_ path: String) async {
    do {
      let value = try await api.get(path, forceNetwork: true)
      guard !Task.isCancelled, api.isActive else { return }
      if values[path] != value { values[path] = value }
      failures[path] = nil
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failures[path] = (error as? ChatFailure)?.status ?? 0
      if gone(path) { values[path] = nil }
    }
  }

  /// One change at a time. `said` is told once it is done; a failure is said by the page, or by the sheet it is in.
  /// `again` is whether what it did changed what the page read.
  func run(_ name: String, again: Bool = true, _ work: @escaping @MainActor () async throws -> String?) {
    guard busy == nil else { return }
    busy = name
    problem = nil
    Task {
      do {
        let said = try await work()
        busy = nil
        guard api.isActive else { return }
        if let said { toast = NessieToast(said) }
        if again { revision += 1 }
      } catch {
        busy = nil
        if api.isActive, !Task.isCancelled { problem = planText("problem.failed") }
      }
    }
  }
}

extension View {
  /// Every page of the calendar reads itself again when something changes, and when the reader comes back to it.
  func planFresh(_ store: PlanStore, key: String, load: @escaping @MainActor () async -> Void) -> some View {
    task(id: key + "#" + String(store.revision)) { await load() }
      .modifier(ClientsInboxLive(api: store.api, key: "calendar:" + key, interval: 120, events: ["directory.updated"]) {
        await load()
      })
      .nessieToast(Binding(get: { store.toast }, set: { store.toast = $0 }))
  }
}
