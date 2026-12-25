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
  private var range: PlanRange { PlanRange(route.query) }
  private var week: String { PlanAPI.week(range.span, people: api.userID) }
  private var ahead: String { PlanAPI.linked("person", api.userID, limit: 100) }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await load() }) {
      CalendarTabs(route: route, current: "mine", navigate: navigate)
      PlanDates(range: range, change: change)
      NessieLoadState(store.phase(week), retry: { store.revision += 1 }, content: days)
    }
    .navigationTitle(calendarText("title"))
    .toolbar {
      NessieBarItems { NessieIconButton(.plus, label: planText("new.event")) { begin(range.first) } }
    }
    .planFresh(store, key: week, load: load)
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

  @ViewBuilder private func days(_ value: ChatValue) -> some View {
    let entries = CalendarPlan.own(value, names: .init(
      untitled: planText("untitled"), busy: planText("kind.busy"), away: planText("kind.off")), now: now)
    let person = value["people"].items.first { $0["self"].yes } ?? .null
    let asked = store[ahead]?["events"].items ?? []
    let asks = asked.filter { CalendarPlan.awaitsAnswer($0, api.userID, now: now) }
    if person != .null { OwnCalendarStep(api: api, person: person, navigate: navigate) }
    AnswerShifts(asks: asks, store: store, navigate: navigate)
    if range.view == "day" {
      OwnDayGrid(entries: entries, day: range.first, hours: person["workingHours"], now: now, open: open)
    }
    // A month names the days that have something; an empty week still says how free each day is.
    let shown = range.days.filter { range.view != "month" || !CalendarPlan.entries(entries, on: $0).isEmpty }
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
        nothingToAnswer: asks.isEmpty, navigate: navigate
      ) { plan($0, entries, person["workingHours"]) }
    }
  }

  private func heading(_ day: Date, _ entries: [PlanEntry], _ hours: ChatValue) -> String {
    guard ClientsCalendarClock.add(1, to: day) > now,
      let free = CalendarPlan.freeMinutes(entries, hours: hours, on: day, now: now) else { return PlanClock.day(day) }
    return PlanClock.day(day) + " · "
      + (free == 0 ? planText("free.none") : planText("free.left", ["time": PlanClock.duration(free)]))
  }

  @MainActor private func load() async { await store.load(week, ahead, Self.tickets) }

  private func change(_ values: [String: String?]) {
    navigate(route.with(query: values.merging(["tab": "mine"]) { $1 }))
  }

  private func open(_ entry: PlanEntry) {
    if let address = entry.address { navigate(address) } else { connected = entry }
  }

  private func begin(_ day: Date) {
    let start = ClientsCalendarClock.local.isDate(day, inSameDayAs: now)
      ? PlanForm.nextSpan("event", now: now).lowerBound : ClientsCalendarClock.hour(9, of: day)
    starting = PlanStart(PlanForm(kind: "event", calendar: "mine", start: start, end: start.addingTimeInterval(3600)))
  }

  /// The next free hour from now, or from the day on screen when that is later.
  private func plan(_ ticket: ChatValue, _ entries: [PlanEntry], _ hours: ChatValue) {
    let from = max(range.first, now)
    let next = ClientsCalendarClock.add(1, to: ClientsCalendarClock.local.startOfDay(for: from))
    let gap = CalendarPlan.nextGap(
      entries, hours: hours, from: from, days: Self.lookAheadDays, minutes: Self.ticketMinutes)
      ?? ClientsCalendarClock.hour(9, of: next)..<ClientsCalendarClock.hour(10, of: next)
    let title = ticket["title"].text.isEmpty ? planText("untitled") : ticket["title"].text
    var form = PlanForm(kind: "block", calendar: "mine", start: gap.lowerBound, end: gap.upperBound)
    form.title = title
    form.ticket = PlanTicket(id: ticket.id, title: title)
    form.project = ticket["projectId"].text
    starting = PlanStart(form)
  }
}

/// The person's day as hours: what is on it beside the hours they work.
private struct OwnDayGrid: View {
  let entries: [PlanEntry]
  let day: Date
  let hours: ChatValue
  let now: Date
  let open: (PlanEntry) -> Void

  var body: some View {
    let whole = ClientsCalendarClock.dayRange(day)
    let timed = CalendarPlan.entries(entries, on: day).filter { !$0.allDay }
    if !timed.isEmpty {
      let ticks = [0, 6, 12, 18].map { hour in
        let mark = ClientsCalendarClock.hour(hour, of: day)
        return NessieCalendarTick(at(mark, whole), PlanClock.time(mark))
      }
      let working = hours == .null ? [NessieCalendarSpan(0, 1)]
        : ClientsCalendarClock.working(hours, within: whole).map { span($0, whole) }
      let blocks = timed.map { entry in
        NessieCalendarBlock(
          span((entry.start..<entry.end).clamped(to: whole), whole),
          label: entry.title + ", " + PlanClock.hours(entry.start, entry.end), tone: planTone(entry)
        ) { open(entry) }
      }
      NessieCalendarGrid(
        ticks: ticks, lanes: [NessieCalendarLane(planText("you"), working: working, blocks: blocks)],
        now: whole.contains(now) ? at(now, whole) : nil)
        .nessiePageMargin()
    }
  }

  private func at(_ date: Date, _ whole: Range<Date>) -> CGFloat {
    CGFloat(date.timeIntervalSince(whole.lowerBound) / whole.upperBound.timeIntervalSince(whole.lowerBound))
  }
  private func span(_ range: Range<Date>, _ whole: Range<Date>) -> NessieCalendarSpan {
    NessieCalendarSpan(at(range.lowerBound, whole), at(range.upperBound, whole))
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
