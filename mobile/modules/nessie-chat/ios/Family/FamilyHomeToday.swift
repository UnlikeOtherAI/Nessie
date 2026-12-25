import NessieUI
import SwiftUI

/// Today: the day's entries from the week the family shares, earliest first, through the
/// Calendar's own read and row. A grown-up sees the whole family's day and the start of tomorrow;
/// a child sees what is theirs and what is everyone's.
struct FamilyHomeToday: View {
  let screen: FamilyScreen
  let viewer: FamilyViewer
  let now: Date
  /// The most rows of today; nil for all of them.
  let limit: Int?
  let revision: Int

  private struct Week {
    let days: [FamilyWeekDay]
    let faces: [String: FamilyFace]
    let unconnected: Bool
  }

  private static let tomorrowRows = 3

  @State private var phase: NessieLoadPhase<Week> = .loading
  @State private var attempt = 0

  private var api: ChatAPI { screen.api }
  private var own: Bool { viewer.presentation != .grownUp }
  private var young: Bool { viewer.presentation == .young }

  var body: some View {
    FamilyHomeLoading(title: familyHomeText("home.today.title"), phase: phase, retry: { attempt += 1 }) { week in
      card(week)
    }
    .task(id: [revision, attempt]) { await load() }
  }

  private func card(_ week: Week) -> some View {
    let mine = { (entry: FamilyWeekEntry) in !own || entry.isFor(viewer.userID) }
    let all = week.days.first?.entries.filter(mine) ?? []
    let today = limit.map { Array(all.prefix($0)) } ?? all
    let next = own || week.days.count < 2 ? [] : Array(week.days[1].entries.prefix(Self.tomorrowRows))
    return FamilyHomeCard(title: familyHomeText("home.today.title")) {
      NessieLink(familyHomeText(young ? "home.today.day" : "home.today.week")) {
        screen.navigate(FamilyRoute.calendar)
      }
    } content: {
      if today.isEmpty {
        NessieListRow(familyHomeText("home.today.empty"), titleLines: 3)
      } else {
        rows(today, faces: week.faces)
      }
      if !next.isEmpty {
        Text(familyHomeText("home.today.tomorrow")).nessieText(.labelStrong, .inkMuted).nessiePageMargin()
        rows(next, faces: week.faces)
      }
      if !own {
        NessieLink(familyHomeText("home.today.add")) {
          screen.navigate(FamilyRoute.calendar + "?new=" + FamilyDay.key(now))
        }
        .nessiePageMargin()
      }
      if viewer.presentation == .grownUp && !viewer.supervised && week.unconnected {
        NessieLink(familyHomeText("home.today.connect")) { screen.navigate(FamilyRoute.me) }.nessiePageMargin()
      }
    }
  }

  private func rows(_ entries: [FamilyWeekEntry], faces: [String: FamilyFace]) -> some View {
    ForEach(entries) { entry in
      FamilyCalendarEntryRow(entry: entry, faces: faces, open: nil)
    }
  }

  private static func monday(_ date: Date) -> Date {
    let day = FamilyDay.startOfDay(date)
    let weekday = Calendar(identifier: .gregorian).component(.weekday, from: day)
    return FamilyDay.adding(days: -((weekday + 5) % 7), to: day)
  }

  private func shaped(_ week: ChatValue, start: Date) -> Week {
    let people = week["people"].items
    return Week(
      days: FamilyWeek.layout(week, start: start, count: 2),
      faces: FamilyFace.byID(FamilyFace.all(week)),
      unconnected: people.first { $0["self"].yes }?["calendar"].text == "not_connected")
  }

  @MainActor private func load() async {
    let today = FamilyDay.startOfDay(now)
    // Sunday's tomorrow is next week's Monday: read through it.
    let from = Self.monday(today)
    let to = FamilyDay.adding(days: 7, to: Self.monday(FamilyDay.adding(days: 1, to: today)))
    let path = "/api/v1/comms/calendar/team-week?from=" + FamilyDay.iso(from) + "&to=" + FamilyDay.iso(to)
    if case .loading = phase, let cached = api.cachedGet(path) {
      phase = .loaded(shaped(cached, start: today))
    }
    do {
      let week = try await api.get(path, forceNetwork: true)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(shaped(week, start: today))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, (error as? ChatFailure)?.refusedDefinitively != true { return }
      phase = .failed(familyHomeText("home.card.failed"))
    }
  }
}
