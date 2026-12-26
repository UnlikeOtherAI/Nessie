import SwiftUI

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
  @State private var hoursSetForYou = false
  @State private var choosingPeople = false
  @State private var loaded = ""
  @State private var loadID = UUID()
  @State private var problem: String?
  @State private var revision = 0
  @State private var draft: ClientsCalendarDraft?
  @State private var detail: ChatValue?
  @State private var consumed = false
  @State private var invited: Int?
  @State private var now = Date()
  private var address: ClientsCalendarAddress { .init(route: route) }
  private var calendars: [ChatValue] { week["calendars"].items }
  private var roster: [ChatValue] { week["roster"].items }
  private var people: [ChatValue] { week["people"].items }
  private var focused: ChatValue? { calendars.first { $0.id == address["calendar"] } }
  private var account: ChatValue? { accounts.first { $0.id == address["account"] } }
  private var slots: [Range<Date>] {
    ClientsCalendarClock.free(people, fallback: ownHours, range: address.range, minutes: address.minutes)
  }

  var body: some View {
    ThemedList {
      controls
      if let problem {
        Text(problem).foregroundStyle(.red)
        Button(calendarText("tryAgain")) { revision += 1 }
      } else if loaded != address.request {
        ProgressView(calendarText("loading"))
      } else {
        if let invited {
          Text(invited == 0 ? calendarText("schedule.createdAlone") : String(
            format: calendarText("The meeting is on your calendar and %lld guests were invited."), locale: locale, Int64(invited)))
        }
        let available = slots
        ForEach(address.days, id: \.self) { day in
          ClientsCalendarDay(day: day, now: now, people: people, calendars: calendars, focused: focused, slots: available,
            openPerson: { update(["view": "week", "people": $0["userId"].text]) },
            openEvent: open, addEvent: { add($0, on: day) }, meeting: { schedule($0) })
        }
        ClientsCalendarLegend(showsFreeTime: focused == nil)
        ownAccountSection
        ClientsCalendarAvailability(api: api, setForYou: hoursSetForYou) { revision += 1 }
        ClientsCalendarManagement(api: api, calendars: calendars, hasProvider: !accounts.isEmpty,
          add: { add($0, on: address.day) }, focus: { update(["calendar": $0.id, "account": nil, "people": nil, "view": "week"]) },
          changed: { revision += 1 })
      }
    }
    .navigationTitle(calendarText("title"))
    .modifier(ClientsCalendarPeople(isPresented: $choosingPeople, roster: roster, chosen: address.people) {
      update(["people": $0])
    })
    .refreshable { await load() }
    .modifier(ClientsInboxLive(
      api: api, key: "calendar:\(route)", interval: 120,
      events: ["directory.updated"]
    ) { await load() })
    .task(id: route + "#" + String(revision)) { await load() }
    .onChange(of: phase) { _, value in if value == .active { revision += 1 } }
    .onReceive(Timer.publish(every: 60, on: .main, in: .common).autoconnect()) { now = $0 }
    .sheet(item: $draft, onDismiss: clearSchedule) { draft in
      ClientsCalendarEventEditor(api: api, draft: draft, calendars: calendars.filter { $0["canChange"].yes },
        people: draft.meeting ? people : roster, saved: { count in
          invited = count
          self.draft = nil
          revision += 1
        }, accounts: { consumed = false; self.draft = nil; navigate("/settings/accounts?tab=mail") })
    }
    .sheet(isPresented: Binding(get: { detail != nil }, set: { if !$0 { detail = nil } })) {
      if let detail { ClientsCalendarDetails(event: detail, people: roster, visible: people) }
    }
  }

  private var controls: some View {
    Section {
      Picker(calendarText("view.label"), selection: Binding(get: { address.week }, set: { update(["view": $0 ? "week" : nil]) })) {
        Text(calendarText("view.day")).tag(false)
        Text(calendarText("view.week")).tag(true)
      }.pickerStyle(.segmented)
      HStack {
        Button { step(-1) } label: { Image(systemName: "chevron.left").frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }
          .accessibilityLabel(calendarText(address.week ? "previousWeek" : "previousDay"))
        Spacer()
        DatePicker(calendarText("view.label"), selection: Binding(get: { address.day }, set: selectDay), displayedComponents: .date)
          .labelsHidden()
        Spacer()
        Button { step(1) } label: { Image(systemName: "chevron.right").frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }
          .accessibilityLabel(calendarText(address.week ? "nextWeek" : "nextDay"))
      }.buttonStyle(.borderless)
      if !address.week {
        HStack {
          ForEach(0..<7, id: \.self) { offset in
            let day = ClientsCalendarClock.add(offset, to: address.monday)
            Button { selectDay(day) } label: {
              VStack {
                Text(day.formatted(.dateTime.weekday(.narrow))).font(.caption)
                Text(day.formatted(.dateTime.day()))
              }.frame(maxWidth: .infinity)
                .foregroundStyle(day == address.day ? Color.accentColor : .primary)
            }.accessibilityLabel(day.formatted(date: .complete, time: .omitted))
          }
        }.buttonStyle(.borderless)
      }
      if !address.range.contains(now) { Button(calendarText("today")) { selectDay(now) } }
      if loaded == address.request {
        Picker(calendarText("freeTime.length"), selection: Binding(get: { address.minutes }, set: {
          update(["length": $0 == 60 ? nil : String($0)])
        })) {
          ForEach([30, 60, 120], id: \.self) { Text(calendarText("freeTime.minutes." + String($0))).tag($0) }
        }
        if !roster.isEmpty {
          Button { choosingPeople = true } label: {
            HStack {
              Text(calendarText("people.label"))
              Spacer()
              Text(address.people.isEmpty ? calendarText("people.everyone") : String(people.count))
            }
          }
        }
        if let focused { Text(calendarName(focused)).font(.headline) }
        else if let account { Text(account["account"].text).font(.headline) }
        if focused != nil || account != nil {
          Button(calendarText("nessie.showAll")) {
            if address["account"] != nil { update(["account": nil, "view": nil, "people": nil, "calendar": nil]) }
            else { update(["calendar": nil]) }
          }
        }
        if let focused, focused["canChange"].yes { Button(calendarText("nessie.addEvent")) { add(focused, on: address.day) } }
        Button(calendarText("schedule.open")) { schedule(slots.first?.lowerBound) }
      }
    }
  }
  private var ownAccountSection: some View {
    let connections = people.first { $0["self"].yes }?["connections"].items ?? []
    let rows = accounts.map { account in connections.first { $0.id == account.id } ?? account }
    return ClientsCalendarConnections(api: api, accounts: rows, openAccount: { account in
      update(["account": account.id, "view": "week", "people": api.userID, "calendar": nil])
    }, changed: { revision += 1 })
  }
  private func update(_ values: [String: String?]) { navigate(address.changing(values)) }
  private func selectDay(_ date: Date) {
    update(["day": ClientsCalendarClock.local.isDateInToday(date) ? nil : ClientsCalendarClock.dayKey(date)])
  }
  private func step(_ direction: Int) { selectDay(ClientsCalendarClock.add(direction * (address.week ? 7 : 1), to: address.day)) }
  private func add(_ calendar: ChatValue, on day: Date) {
    let start = ClientsCalendarClock.local.isDateInToday(day) ? ClientsCalendarClock.roundedNow(3600)
      : ClientsCalendarClock.local.date(bySettingHour: 9, minute: 0, second: 0, of: day) ?? day
    draft = .init(calendar: calendar, start: start, end: start.addingTimeInterval(Double(address.minutes * 60)))
  }
  private func open(_ event: ChatValue, _ calendar: ChatValue?) {
    // The person's own calendar has no lane: its events stand on their row, which holds less than the calendar does.
    let own = calendars.first { $0["mine"].yes }
    let kept = calendar == nil ? own?["events"].items.first { !event.id.isEmpty && $0.id == event.id } : event
    if let kept, let calendar = calendar ?? own, calendar["canChange"].yes,
      let range = ClientsCalendarClock.range(kept) {
      draft = .init(calendar: calendar, event: kept, start: range.lowerBound, end: range.upperBound)
    } else { detail = event }
  }
  private func schedule(_ slot: Date?, guests: String = "") {
    let start = slot ?? ClientsCalendarClock.roundedNow(3600)
    invited = nil
    draft = .init(start: start, end: start.addingTimeInterval(Double(address.minutes * 60)), guests: guests)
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
      if let cachedList = api.cachedGet("/api/v1/comms/calendars") { accounts = cachedList["accounts"].items }
      loaded = request
    }
    do {
      async let directory = api.get("/api/v1/comms/calendars", forceNetwork: true)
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
      if let hours { await startHours(hours) }
    } catch {
      if loadID == id && !Task.isCancelled && api.isActive {
        let status = (error as? ChatFailure)?.status ?? 0
        if status == 403 || status == 404 || status == 410 { week = .null; accounts = [] }
        problem = calendarReason(error, loading: true)
      }
    }
  }
  /// A person who never set any hours gets the usual week on their first visit, and is told so.
  /// A refusal is not repeated until the page opens again.
  @MainActor private func startHours(_ settings: ChatValue) async {
    guard !startedHours, ClientsCalendarHours.setting(ClientsCalendarHours.key, in: settings) == .null else { return }
    startedHours = true
    let week = ClientsCalendarHours.week(ClientsCalendarHours.usualDays)
    guard (try? await ClientsCalendarHours.save(ClientsCalendarHours.key, week, api: api)) != nil else {
      if Task.isCancelled { startedHours = false }
      return
    }
    guard api.isActive else { return }
    hoursSetForYou = true
    revision += 1
  }
}
