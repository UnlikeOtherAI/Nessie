import NessieUI
import SwiftUI

/// Mine: the person's own days, from every source they have, with what is still waiting for a place in them:
/// shifts to answer first, then open tickets.
struct CalendarMinePage: View {
  /// How long time set aside for a ticket starts as, and how far ahead a free hour for it is looked for.
  private static let ticketMinutes = 60
  private static let lookAheadDays = 28

  let api: ChatAPI
  let route: ClientsRoute
  let navigate: (String) -> Void
  @Environment(\.horizontalSizeClass) private var width
  @StateObject private var store: PlanStore
  @State private var now = Date()
  @State private var starting: PlanStart?
  @State private var connected: PlanEntry?

  init(api: ChatAPI, route: ClientsRoute, navigate: @escaping (String) -> Void) {
    self.api = api
    self.route = route
    self.navigate = navigate
    _store = StateObject(wrappedValue: PlanStore(api))
  }

  private static let tickets = "/api/v1/tasks?assignee=me"
  private var names: PlanNames {
    PlanNames(untitled: planText("untitled"), busy: planText("kind.busy"), away: planText("kind.off"))
  }
  private var range: PlanRange { PlanRange(route.query) }
  /// Seven lines of hours need an iPad's width. An iPhone has the week as a strip of its days, each opening.
  private var asStrip: Bool { range.view == "week" && width != .regular }
  private var week: String { PlanAPI.week(range.read, people: api.userID) }
  private var ahead: String { PlanAPI.linked("person", api.userID, limit: 100) }

  var body: some View {
    let entries = store[week].map { CalendarPlan.own($0, names: names, now: now) } ?? []
    NessieScreen(surface: .grouped, width: .full, onRefresh: { await load() }) {
      CalendarTabs(route: route, current: "mine", navigate: navigate)
      PlanDates(range: range, now: now, change: change)
      if range.isChosen || asStrip { PlanDayChoice(range: range, now: now, entries: entries, choose: show) }
      NessieLoadState(store.phase(week), retry: { store.revision += 1 }, content: { days($0, entries) })
    }
    .navigationTitle(calendarText("title"))
    .toolbar {
      NessieBarItems { NessieIconButton(.plus, label: planText("new.event")) { begin(range.newDay(now)) } }
    }
    .planFresh(store, api: api, key: week, load: load)
    .onReceive(Timer.publish(every: 60, on: .main, in: .common).autoconnect()) { now = $0 }
    .planEditor($starting, api: api) { _ in
      store.toast = NessieToast(planText("saved.added"))
      store.revision += 1
    }
    .nessieSheet(connected?.title ?? "", isPresented: Binding(
      get: { connected != nil }, set: { if !$0 { connected = nil } })) {
        if let connected { ConnectedEvent(entry: connected) }
      }
  }

  @ViewBuilder private func days(_ value: ChatValue, _ entries: [PlanEntry]) -> some View {
    let person = value["people"].items.first { $0["self"].yes } ?? .null
    let asked = store[ahead]?["events"].items ?? []
    let asks = asked.filter { CalendarPlan.awaitsAnswer($0, api.userID, now: now) }
    if person != .null { OwnCalendarStep(api: api, person: person, navigate: navigate) }
    AnswerShifts(asks: asks, store: store, navigate: navigate)
    if range.view == "day" || (range.view == "week" && !asStrip) {
      OwnHours(range: range, entries: entries, hours: person["workingHours"], now: now, open: open) {
        change(["view": "day", "day": ClientsCalendarClock.dayKey($0)])
      }
    }
    // A list names the days that have something; an empty day still says how free it is.
    let shown = range.view == "month" ? [range.shown]
      : range.days.filter { range.view != "list" || !CalendarPlan.entries(entries, on: $0).isEmpty }
    if shown.isEmpty { NessieEmptyState(planText("list.empty"), icon: .calendar) }
    ForEach(shown, id: \.self) { day in
      let on = CalendarPlan.entries(entries, on: day)
      NessieSection(heading(day, entries, person["workingHours"])) {
        ForEach(on) { PlanRow(entry: $0, day: day, people: value["roster"].items, reader: api.userID, open: open) }
        if on.isEmpty {
          NessieListRow(planText("list.free"), leading: .icon(.plus)) { begin(day) }
            .accessibilityLabel(planText("newOn", ["day": PlanClock.long(day)]))
        }
      }
    }
    if let tickets = store[Self.tickets], store[ahead] != nil {
      TicketsToPlan(
        groups: CalendarPlan.ticketsToPlan(tickets.items, planned: asked + CalendarPlan.ownEvents(value), now: now),
        nothingToAnswer: asks.isEmpty, store: store, navigate: navigate, plan: plan)
    }
  }

  private func heading(_ day: Date, _ entries: [PlanEntry], _ hours: ChatValue) -> String {
    guard ClientsCalendarClock.add(1, to: day) > now,
      let free = CalendarPlan.freeMinutes(entries, hours: hours, on: day, now: now) else { return PlanClock.day(day) }
    return PlanClock.day(day) + " · "
      + (free == 0 ? planText("free.none") : planText("free.left", ["time": PlanClock.duration(free)]))
  }

  @MainActor private func load() async {
    await store.load(week, ahead, Self.tickets)
    await store.startHours(week)
  }

  private func change(_ values: [String: String?]) {
    navigate(route.with(query: values.merging(["tab": "mine"]) { $1 }))
  }

  private func show(_ day: Date) {
    change(["view": asStrip ? "day" : range.view, "day": ClientsCalendarClock.dayKey(day)])
  }

  private func open(_ entry: PlanEntry) {
    if let address = entry.address { navigate(address) } else { connected = entry }
  }

  private func begin(_ day: Date) {
    let start = ClientsCalendarClock.local.isDate(day, inSameDayAs: now)
      ? PlanForm.nextSpan("event", now: now).lowerBound : ClientsCalendarClock.hour(9, of: day)
    starting = PlanStart(PlanForm(kind: "event", calendar: "mine", start: start, end: start.addingTimeInterval(3600)))
  }

  /// The next free hour from now. The weeks it is looked for in are read first: the days on screen may not hold them.
  private func plan(_ ticket: ChatValue) {
    let title = ticket["title"].text.isEmpty ? planText("untitled") : ticket["title"].text
    store.run("plan:" + ticket.id, again: false) {
      let from = Date()
      let today = ClientsCalendarClock.local.startOfDay(for: from)
      let ahead = today..<ClientsCalendarClock.add(Self.lookAheadDays, to: today)
      let value = try await api.get(PlanAPI.week(ahead, people: api.userID))
      let hours = value["people"].items.first { $0["self"].yes }?["workingHours"] ?? .null
      let gap = CalendarPlan.nextGap(
        CalendarPlan.own(value, names: names, now: from), hours: hours, from: from, days: Self.lookAheadDays,
        minutes: Self.ticketMinutes)
        ?? ClientsCalendarClock.hour(9, of: ahead.upperBound)..<ClientsCalendarClock.hour(10, of: ahead.upperBound)
      var form = PlanForm(kind: "block", calendar: "mine", start: gap.lowerBound, end: gap.upperBound)
      form.title = title
      form.ticket = PlanTicket(id: ticket.id, title: title)
      form.project = ticket["projectId"].text
      starting = PlanStart(form)
      return nil
    }
  }
}

/// The person's days as hours: what is on them beside the hours they work. A week has a line for every day, and
/// the name of one opens it.
private struct OwnHours: View {
  let range: PlanRange
  let entries: [PlanEntry]
  let hours: ChatValue
  let now: Date
  let open: (PlanEntry) -> Void
  let show: (Date) -> Void

  var body: some View {
    let timed = entries.filter { !$0.allDay }
    let axis = PlanAxis(range.days, timed: timed.map { $0.start..<max($0.start, $0.end) })
    let isWeek = range.view == "week"
    let isEmpty = CalendarPlan.entries(timed, on: range.first).isEmpty
    if isWeek || !isEmpty {
      PlanLanes(lanes: range.days.map { day in
        PlanLane(
          label: isWeek ? name(day) : planText("you"), axis: axis.only(day),
          working: hours == .null ? nil
            : ClientsCalendarClock.working(hours, within: ClientsCalendarClock.dayRange(day)),
          entries: CalendarPlan.entries(entries, on: day).filter { !$0.allDay || $0.away },
          openLabel: isWeek ? { show(day) } : nil)
      }, now: isWeek ? nil : now, open: open)
    }
  }

  private func name(_ day: Date) -> String {
    let today = ClientsCalendarClock.local.isDate(day, inSameDayAs: now)
    return (today ? planText("today") + " · " : "") + PlanClock.day(day)
  }
}

/// An event of the reader's own connected calendar, or time they are away: all it says, changed where it is kept.
private struct ConnectedEvent: View {
  let entry: PlanEntry

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieValueRow(planText("field.when"), value: PlanClock.whole(entry.start, entry.end, allDay: entry.allDay))
        if !entry.place.isEmpty { NessieValueRow(planText("field.place"), value: entry.place) }
        if entry.kind != "off" {
          NessieValueRow(planText("field.calendar"), value: planText("connected.owner"))
        }
      }
      PlanNote(planText(entry.kind == "off" ? "connected.offNote" : "connected.note"))
    }
  }
}
