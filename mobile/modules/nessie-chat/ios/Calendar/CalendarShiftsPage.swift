import NessieUI
import SwiftUI

/// Shifts: who works where, on what and when, for the whole team. One section for each person, crew, project, place
/// or vehicle, whichever the question is about; what still needs people always comes first.
struct CalendarShiftsPage: View {
  let api: ChatAPI
  let route: ClientsRoute
  let navigate: (String) -> Void
  @StateObject private var store: PlanStore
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
  private var path: String { PlanAPI.schedule(range.span) }
  /// People's own calendars are asked beside the plan, never before it is drawn.
  private var week: String { PlanAPI.week(range.span) }
  private var plan: PlanAround? { store[path].map { PlanAround(schedule: $0) } }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await load() }) {
      CalendarTabs(route: route, current: "shifts", navigate: navigate)
      PlanDates(range: range, change: change)
      if range.view != "month" {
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
    .planFresh(store, key: path, load: load)
    .planEditor($starting, api: api) { _ in
      store.toast = NessieToast(planText("saved.added"))
      store.revision += 1
    }
    .modifier(CopyWeek(
      monday: ClientsCalendarClock.monday(of: range.first), store: store, isPresented: $copying
    ) { change(["day": ClientsCalendarClock.dayKey($0)]) })
  }

  @ViewBuilder private func shifts(_ schedule: ChatValue) -> some View {
    let events = CalendarPlan.scheduled(schedule, in: range.span)
    let people = schedule["people"].items
    let checks = schedule["checks"].items + CalendarPlan.busyChecks(
      events, everyone: people.map { $0["userId"].text }, week: store[week]?["people"].items ?? [])
    let canPlan = schedule["canPlan"].yes
    let warnings = Dictionary(grouping: checks) { $0["eventId"].text }.mapValues { about in
      about.map {
        planCheckSentence(
          $0, people: people, bookables: schedule["bookables"].items, events: events, reader: api.userID)
      }.joined(separator: " ")
    }
    if canPlan {
      PublishDrafts(drafts: CalendarPlan.drafts(schedule, events), store: store)
      let listed = CalendarPlan.listed(checks)
      if !listed.isEmpty {
        LookFirst(count: listed.count) {
          PlanChecks(
            checks: listed, events: events, people: people, bookables: schedule["bookables"].items,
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
    } else if range.view == "month" {
      ShiftDays(
        range: range, events: events, people: people, warnings: warnings, reader: api.userID, navigate: navigate)
    } else {
      ShiftSections(
        range: range, rows: CalendarPlan.rows(schedule, events, by: by), by: by, people: people, warnings: warnings,
        reader: api.userID, navigate: navigate, begin: canPlan ? begin : nil)
    }
  }

  @MainActor private func load() async { await store.load(path, week) }

  private func change(_ values: [String: String?]) {
    navigate(route.with(query: values.merging(["tab": "shifts"]) { $1 }))
  }

  /// A new shift on the day in view, already given to the row it was asked for on.
  private func begin(_ row: String) {
    guard let plan else { return }
    let today = ClientsCalendarClock.local.startOfDay(for: Date())
    let day = range.span.contains(today) ? today : range.first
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

/// A month of shifts, day by day; a day with nothing on it is left out.
private struct ShiftDays: View {
  let range: PlanRange
  let events: [ChatValue]
  let people: [ChatValue]
  let warnings: [String: String]
  let reader: String
  let navigate: (String) -> Void

  var body: some View {
    let entries = events.filter(CalendarPlan.isWork)
      .compactMap { CalendarPlan.entry($0, user: reader, now: Date()) }
    ForEach(range.days.filter { !CalendarPlan.entries(entries, on: $0).isEmpty }, id: \.self) { day in
      NessieSection(PlanClock.long(day)) {
        ForEach(CalendarPlan.entries(entries, on: day)) { entry in
          PlanRow(entry: entry, day: day, people: people, reader: reader, warning: warnings[entry.id]) {
            $0.address.map(navigate)
          }
        }
      }
    }
  }
}

private struct ShiftSections: View {
  let range: PlanRange
  let rows: [ShiftRow]
  let by: String
  let people: [ChatValue]
  let warnings: [String: String]
  let reader: String
  let navigate: (String) -> Void
  /// Plans a shift for a row; nil for somebody who does not plan.
  let begin: ((String) -> Void)?

  var body: some View {
    ForEach(rows.filter { !$0.events.isEmpty }) { row in
      NessieSection(row.named ? nil : name(row)) {
        if row.named {
          NessieListRow(
            name(row), subtitle: load(row), leading: leading(row), accessory: .chevron, isEmphasized: true
          ) { open(row) }
            .accessibilityHint(planText("resource.open", ["name": name(row)]))
        }
        ForEach(entries(row)) { entry in
          PlanRow(
            entry: entry, day: range.view == "day" ? range.first : nil, people: people, reader: reader,
            warning: warnings[entry.id]
          ) { $0.address.map(navigate) }
        }
      }
    }
    let quiet = rows.filter { $0.events.isEmpty && $0.named }
    if !quiet.isEmpty {
      NessieSection(planText("rows.nothing")) {
        ForEach(quiet) { row in
          NessieListRow(
            name(row), subtitle: load(row), leading: leading(row),
            accessory: begin == nil ? .chevron : .value(planText("new.shift"))
          ) {
            if let begin { begin(row.id) } else { open(row) }
          }
        }
      }
    }
  }

  private func entries(_ row: ShiftRow) -> [PlanEntry] {
    row.events.compactMap { CalendarPlan.entry($0, user: reader, now: Date()) }.sorted { $0.start < $1.start }
  }

  private func name(_ row: ShiftRow) -> String {
    if row.id == ShiftRow.open { return planText("rows.open") }
    if row.id == ShiftRow.none { return planText("rows.none." + by) }
    return row.person == nil ? row.name : planName(row.id, people, reader: reader)
  }

  private func leading(_ row: ShiftRow) -> NessieRowLeading {
    switch by {
    case "person": return .avatar(NessieAvatar(name: row.name.isEmpty ? planText("someone") : row.name))
    case "crew": return .icon(.users)
    case "project": return .icon(.folder)
    case "place": return .icon(.pin)
    default: return .icon(.tools)
    }
  }

  /// How full a row is: a person's planned hours beside the hours they work, anything else's shifts.
  private func load(_ row: ShiftRow) -> String? {
    guard let person = row.person else {
      let count = row.events.filter { $0["kind"].text == "shift" }.count
      return count > 0 ? planCount("rows.shifts", count) : nil
    }
    let planned = CalendarPlan.plannedMinutes(row.events, user: row.id, in: range.span)
    if let hours = CalendarPlan.workingMinutes(person, in: range.span) {
      return planText("rows.hours", ["planned": PlanClock.duration(planned), "hours": PlanClock.duration(hours)])
    }
    return planned > 0 ? PlanClock.duration(planned) : nil
  }

  private func open(_ row: ShiftRow) {
    switch by {
    // A person opens as their whole week: shifts beside everything else they show the team.
    case "person":
      navigate(ClientsLink.path(["calendar"], query: [
        "tab": "team", "view": "week", "day": ClientsCalendarClock.dayKey(range.first), "people": row.id
      ]))
    case "project": navigate(ClientsLink.path(["projects", row.id]))
    default: navigate(ClientsLink.path(["calendar", by + "s", row.id]))
    }
  }
}
