import NessieUI
import SwiftUI

/// Team: who is free, and when everybody is. Arranging a meeting starts here.
struct ClientsCalendarPage: View {
  let api: ChatAPI
  let route: String
  let navigate: (String) -> Void
  @Environment(\.scenePhase) private var phase
  @Environment(\.locale) private var locale
  @State private var week: ChatValue = .null
  @State private var accounts: [ChatValue] = []
  @State private var ownHours: ChatValue = .null
  @State private var startedHours = false
  @State private var choosingPeople = false
  @State private var loaded = ""
  @State private var loadID = UUID()
  @State private var problem: String?
  @State private var revision = 0
  @State private var draft: ClientsCalendarMeetingDraft?
  @State private var adding: PlanStart?
  @State private var detail: ChatValue?
  @State private var consumed = false
  @State private var toast: NessieToast?
  @State private var now = Date()
  private var address: ClientsCalendarAddress { .init(route: route) }
  private var range: PlanRange { address.plan }
  private var calendars: [ChatValue] { week["calendars"].items }
  private var roster: [ChatValue] { week["roster"].items }
  private var people: [ChatValue] { week["people"].items }
  private var focused: ChatValue? { calendars.first { $0.id == address["calendar"] } }
  private var account: ChatValue? { accounts.first { $0.id == address["account"] } }
  private var slots: [Range<Date>] {
    ClientsCalendarClock.free(people, fallback: ownHours, range: range.span, minutes: address.minutes)
  }

  var body: some View {
    NessieScreen(surface: .grouped, width: .full, onRefresh: { await load() }) {
      if let route = ClientsRoute(path: route) { CalendarTabs(route: route, current: "team", navigate: navigate) }
      PlanDates(range: range, now: now, views: ClientsCalendarAddress.views, change: update)
      if let problem {
        NessieErrorState(problem) { revision += 1 }
      } else if loaded != address.request {
        NessieSkeleton()
      } else {
        controls
        let available = slots
        if range.view == "month" {
          ClientsCalendarMonth(
            range: range, now: now, people: people, calendars: calendars, focused: focused, slots: available,
            openDay: { update(["view": "day", "day": ClientsCalendarClock.dayKey($0)]) }, openPerson: openWeek)
        } else {
          ForEach(range.days, id: \.self) { day in
            ClientsCalendarDay(
              day: day, now: now, people: people, calendars: calendars, focused: focused, slots: available,
              openPerson: openWeek, openEvent: open, addEvent: { add($0, on: day) }, meeting: { schedule($0) })
          }
        }
        ClientsCalendarLegend(showsFreeTime: focused == nil, isMonth: range.view == "month")
      }
    }
    .navigationTitle(calendarText("title"))
    .toolbar {
      NessieBarItems {
        NessieIconButton(.calendarClock, label: calendarText("schedule.open")) { schedule(slots.first?.lowerBound) }
      }
    }
    .modifier(ClientsCalendarPeople(isPresented: $choosingPeople, roster: roster, chosen: address.people) {
      update(["people": $0])
    })
    .modifier(ClientsInboxLive(
      api: api, key: "calendar:\(route)", interval: 120,
      events: ["directory.updated"]
    ) { await load() })
    .task(id: route + "#" + String(revision)) { await load() }
    .onChange(of: phase) { _, value in if value == .active { revision += 1 } }
    .onReceive(Timer.publish(every: 60, on: .main, in: .common).autoconnect()) { now = $0 }
    .nessieToast($toast)
    .sheet(item: $draft, onDismiss: clearSchedule) { draft in
      ClientsCalendarMeeting(api: api, draft: draft, people: people, close: scheduled, accounts: {
        consumed = false
        self.draft = nil
        navigate("/settings/accounts?tab=mail")
      })
    }
    .planEditor($adding, api: api) { _ in revision += 1 }
    .nessieSheet(
      detail.map(ClientsCalendarDay.title) ?? "",
      isPresented: Binding(get: { detail != nil }, set: { if !$0 { detail = nil } })
    ) {
      if let detail { ClientsCalendarDetails(event: detail, people: roster, visible: people) }
    }
  }

  @ViewBuilder private var controls: some View {
    if let name = focused.map(planCalendarName) ?? account?["account"].text {
      NessieNotice(name) {
        NessieButton(calendarText("nessie.showAll"), size: .compact) {
          if address["account"] != nil { update(["account": nil, "view": nil, "people": nil, "calendar": nil]) }
          else { update(["calendar": nil]) }
        }
      }
      .nessiePageMargin()
    }
    NessieSection {
      PlanChoice(
        label: calendarText("freeTime.length"), value: String(address.minutes),
        options: [30, 60, 120].map { NessieOption(String($0), calendarText("freeTime.minutes." + String($0))) },
        icon: .clock
      ) { update(["length": $0 == "60" ? nil : $0]) }
      if !roster.isEmpty {
        NessieListRow(
          calendarText("people.label"),
          subtitle: address.people.isEmpty ? calendarText("people.everyone")
            : people.map(calendarPerson).joined(separator: ", "),
          leading: .icon(.users), accessory: .chevron
        ) { choosingPeople = true }
      }
    }
    if focused == nil, account == nil {
      NessieButton(calendarText("schedule.open"), icon: .calendarClock, fullWidth: true) {
        schedule(slots.first?.lowerBound)
      }
      .nessiePageMargin()
    }
  }

  private func update(_ values: [String: String?]) {
    navigate(address.changing(values.merging(["tab": "team"]) { $1 }))
  }
  private func openWeek(_ person: ChatValue) { update(["view": "week", "people": person["userId"].text]) }
  private func add(_ calendar: ChatValue, on day: Date) {
    let start = ClientsCalendarClock.local.isDateInToday(day) ? ClientsCalendarClock.roundedNow(3600)
      : ClientsCalendarClock.hour(9, of: day)
    adding = PlanStart(PlanForm(
      kind: "event", calendar: calendar.id, start: start,
      end: start.addingTimeInterval(Double(address.minutes * 60))))
  }
  /// An event kept in Nessie has a page of its own; one of a connected calendar says what it may here.
  private func open(_ event: ChatValue, _ calendar: ChatValue?) {
    let kept = event["eventId"].text.isEmpty ? calendar == nil ? "" : event.id : event["eventId"].text
    if kept.isEmpty { detail = event } else { navigate(CalendarPlan.address(event: kept)) }
  }
  private func schedule(_ slot: Date?, guests: String = "") {
    let start = slot ?? ClientsCalendarClock.roundedNow(3600)
    draft = .init(start: start, end: start.addingTimeInterval(Double(address.minutes * 60)), guests: guests)
  }
  private func scheduled(_ invited: Int?) {
    draft = nil
    guard let invited else { return }
    toast = NessieToast(invited == 0 ? calendarText("schedule.createdAlone") : String(
      format: calendarText("The meeting is on your calendar and %lld guests were invited."), locale: locale,
      Int64(invited)))
    revision += 1
  }
  private func clearSchedule() {
    guard consumed, address["schedule"] == "1" else { return }
    update(["schedule": nil, "guest": nil])
  }
  @MainActor private func load() async {
    let id = UUID()
    loadID = id
    let request = address.request
    problem = nil
    if week == .null, let cachedWeek = api.cachedGet(request) {
      week = cachedWeek
      if let cachedList = api.cachedGet(PlanAPI.calendars) { accounts = cachedList["accounts"].items }
      loaded = request
    }
    do {
      async let directory = api.get(PlanAPI.calendars, forceNetwork: true)
      async let read = api.get(request, forceNetwork: true)
      async let settings = api.get(
        ClientsCalendarHours.path([ClientsCalendarHours.key, ClientsCalendarHours.zoneKey]), forceNetwork: true
      )
      let (result, list) = try await (read, directory)
      let hours = try? await settings
      try Task.checkCancellation()
      guard loadID == id, api.isActive else { return }
      week = result
      accounts = list["accounts"].items
      ownHours = hours.map(ClientsCalendarHours.own) ?? .null
      loaded = request
      if address["schedule"] != "1" { consumed = false }
      else if !consumed {
        consumed = true
        schedule(slots.first?.lowerBound, guests: address["guest"] ?? "")
      }
      if let hours, !startedHours {
        // Not asked again until the page opens again, whatever came of it.
        startedHours = true
        if await ClientsCalendarHours.startUsual(hours, api: api) { revision += 1 }
        else if Task.isCancelled { startedHours = false }
      }
    } catch {
      if loadID == id && !Task.isCancelled && api.isActive {
        let status = (error as? ChatFailure)?.status ?? 0
        if status == 403 || status == 404 || status == 410 { week = .null; accounts = [] }
        problem = calendarReason(error, loading: true)
      }
    }
  }
}
