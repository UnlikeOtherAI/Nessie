import NessieUI
import SwiftUI

/// Shifts: who works where, on what and when, for the whole team. One section for each person, crew, project, place
/// or vehicle, whichever the question is about; what still needs people always comes first.
struct CalendarShiftsPage: View {
  let api: ChatAPI
  let route: ClientsRoute
  let navigate: (String) -> Void
  @StateObject private var store: PlanStore
  @State private var now = Date()
  @State private var starting: PlanStart?
  @State private var copying = false

  init(api: ChatAPI, route: ClientsRoute, navigate: @escaping (String) -> Void) {
    self.api = api
    self.route = route
    self.navigate = navigate
    _store = StateObject(wrappedValue: PlanStore(api))
  }

  private var range: PlanRange { PlanRange(route.query) }
  private var by: String { CalendarPlan.rowKinds.first { $0 == route.query["by"] } ?? "person" }
  private var path: String { PlanAPI.schedule(range.read) }
  /// People's own calendars are asked beside the plan, never before it is drawn.
  private var week: String { PlanAPI.week(range.read) }
  private var plan: PlanAround? { store[path].map { PlanAround(schedule: $0) } }

  var body: some View {
    NessieScreen(surface: .grouped, width: .full, onRefresh: { await load() }) {
      CalendarTabs(route: route, current: "shifts", navigate: navigate)
      PlanDates(range: range, now: now, change: change)
      if range.isChosen {
        PlanDayChoice(range: range, now: now, entries: planned(store[path]), tone: shiftTone) {
          change(["day": ClientsCalendarClock.dayKey($0)])
        }
      }
      if hasRows {
        NessieChipStrip {
          ForEach(CalendarPlan.rowKinds, id: \.self) { kind in
            NessieChip(planText("rows.by." + kind), isSelected: kind == by) { change(["by": kind]) }
          }
        }
      }
      NessieLoadState(store.phase(path), retry: { store.revision += 1 }, content: shifts)
    }
    .navigationTitle(calendarText("title"))
    .toolbar {
      NessieBarItems {
        if plan?.canPlan == true {
          NessieIconButton(.copy, label: planText("copy.open")) { copying = true }
          NessieIconButton(.plus, label: planText("new.shift")) { begin(ShiftRow.open) }
        }
      }
    }
    .planFresh(store, api: api, key: path, load: load)
    .onReceive(Timer.publish(every: 60, on: .main, in: .common).autoconnect()) { now = $0 }
    .planEditor($starting, api: api) { _ in
      store.toast = NessieToast(planText("saved.added"))
      store.revision += 1
    }
    .modifier(CopyWeek(
      monday: ClientsCalendarClock.monday(of: range.shown), store: store, isPresented: $copying
    ) { change(["day": ClientsCalendarClock.dayKey($0)]) })
  }

  /// A day and a week have a row for everybody; a month and a list go day by day.
  private var hasRows: Bool { range.view == "day" || range.view == "week" }

  /// The work of the days read, the days beside a month's included, as the grids draw it.
  private func planned(_ schedule: ChatValue?) -> [PlanEntry] {
    guard let schedule else { return [] }
    return CalendarPlan.scheduled(schedule, in: range.read).filter(CalendarPlan.isWork)
      .compactMap { CalendarPlan.entry($0, user: api.userID, now: now) }
  }

  @ViewBuilder private func shifts(_ schedule: ChatValue) -> some View {
    // The days read may be more than the days asked about: a warning can name something on one of the others.
    let around = CalendarPlan.scheduled(schedule, in: range.read)
    let events = CalendarPlan.scheduled(schedule, in: range.span)
    let people = schedule["people"].items
    let shown = Set(events.map(\.id))
    let checks = (schedule["checks"].items + CalendarPlan.busyChecks(
      around, everyone: people.map { $0["userId"].text }, week: store[week]?["people"].items ?? []))
      .filter { shown.contains($0["eventId"].text) }
    let canPlan = schedule["canPlan"].yes
    let named = around + schedule["against"].items
    // How many people are missing is on the shift's own row already.
    let told = checks.filter { $0["kind"].text != "short" }
    let warnings = Dictionary(grouping: told) { $0["eventId"].text }.mapValues { about in
      about.map {
        planCheckSentence(
          $0, people: people, bookables: schedule["bookables"].items, events: named, reader: api.userID)
      }.joined(separator: " ")
    }
    if canPlan {
      PublishDrafts(drafts: CalendarPlan.drafts(schedule, events), store: store)
      let listed = CalendarPlan.listed(checks, among: shown)
      if !listed.isEmpty {
        LookFirst(count: listed.count) {
          PlanChecks(
            checks: listed, events: named, people: people, bookables: schedule["bookables"].items,
            reader: api.userID, navigate: navigate)
        }
      }
    }
    if !events.contains(where: CalendarPlan.isWork) {
      NessieEmptyState(
        planText("shifts.none"), message: planText(canPlan ? "shifts.noneHelp" : "shifts.noneYet"), icon: .briefcase
      ) {
        if canPlan { NessieButton(planText("new.shift"), variant: .primary) { begin(ShiftRow.open) } }
      }
    } else if hasRows {
      let rows = CalendarPlan.rows(schedule, events, by: by)
      let words = ShiftRowWords(range: range, by: by, people: people, reader: api.userID, navigate: navigate)
      ShiftRoster(rows: rows, words: words, warnings: warnings, now: now)
      ShiftSections(rows: rows, words: words, warnings: warnings, now: now, begin: canPlan ? begin : nil)
    } else {
      ShiftDays(
        range: range, entries: planned(schedule), people: people, warnings: warnings, reader: api.userID,
        navigate: navigate, begin: canPlan ? { begin(ShiftRow.open) } : nil)
    }
  }

  @MainActor private func load() async {
    await store.load(path, week)
    await store.startHours(week)
  }

  private func change(_ values: [String: String?]) {
    navigate(route.with(query: values.merging(["tab": "shifts"]) { $1 }))
  }

  /// A new shift on the day in view, already given to the row it was asked for on.
  private func begin(_ row: String) {
    guard let plan else { return }
    let day = range.newDay(now)
    var form = PlanForm(
      kind: "shift", calendar: plan.shifts, start: ClientsCalendarClock.hour(8, of: day),
      end: ClientsCalendarClock.hour(16, of: day))
    if row != ShiftRow.open, row != ShiftRow.none {
      switch by {
      case "person": form.attendees = [row]
      case "crew": form = plan.with(crew: row, form)
      case "project": form.project = row
      case "place": form.place = row
      default: form.bookables = [row]
      }
    }
    starting = PlanStart(form)
  }
}
