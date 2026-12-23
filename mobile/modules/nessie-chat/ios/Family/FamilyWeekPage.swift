import NessieUI
import SwiftUI

/// The family's next seven days on one screen (docs/plans/2026-12-22-family-redesign/calendar.md):
/// the family's own calendar, each person's connected calendar as far as they show the family,
/// and the family's dated to-dos, from today (`GET /api/v1/comms/calendar/team-week`). A strip of
/// the days, names to choose whose week, one list, and a line that says when it was last checked
/// and what it covers. A child's screen is "My week": what is theirs and the whole family's, with
/// nobody else to choose. An entry opens; the family's own can be changed and removed.
struct FamilyWeekPage: View {
  let api: ChatAPI
  let viewer: FamilyViewer
  /// `?new=YYYY-MM-DD`: Home's "Add" on Today, a link, a page tool.
  let newEntryDay: String?
  let navigate: (String) -> Void
  /// Shows the page's own Calendar, where a person connects theirs and chooses what the family sees.
  let openSettings: () -> Void

  private struct Loaded {
    let start: Date
    let week: ChatValue
    let days: [FamilyWeekDay]
    /// Everybody in the family, in the roster's order, and by id.
    let people: [FamilyFace]
    let faces: [String: FamilyFace]
    let checkedAt: Date
  }

  /// A place in the list the screen is asked to show; the count lets the same one be asked twice.
  private struct Shown: Equatable {
    var anchor = ""
    var count = 0
  }

  @Environment(\.horizontalSizeClass) private var widthClass
  @Environment(\.scenePhase) private var scenePhase
  @State private var today: Date
  /// How far the seven days on screen start from today; 0 is "from today".
  @State private var offset: Int
  /// Whose week: never remembered, so the screen always opens on everyone.
  @State private var chosen: String?
  @State private var selected: String
  @State private var shown = Shown()
  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0
  /// The last check did not get through; the days shown are the ones before it.
  @State private var checkFailed = false
  @State private var checking = false
  /// Whether this installation offers a calendar to connect; read once.
  @State private var offersCalendar: Bool?
  @State private var target: FamilyEntryTarget?
  @State private var facts: FamilyWeekEntry?
  /// The entry just added, marked in the list until the next press.
  @State private var added: ChatValue?
  /// The added entry the list has already gone to.
  @State private var shownAdded: String?
  @State private var toast: NessieToast?
  @State private var askedCleared = false

  init(
    api: ChatAPI, viewer: FamilyViewer, newEntryDay: String?, navigate: @escaping (String) -> Void,
    openSettings: @escaping () -> Void
  ) {
    self.api = api
    self.viewer = viewer
    self.newEntryDay = newEntryDay
    self.navigate = navigate
    self.openSettings = openSettings
    let today = FamilyDay.startOfDay(Date())
    let asked = newEntryDay.flatMap { FamilyDay.date(of: $0) }
    _today = State(initialValue: today)
    _offset = State(initialValue: Self.days(from: today, to: FamilyWeek.rangeStart(today, showing: asked ?? today)))
    _selected = State(initialValue: FamilyDay.key(asked ?? today))
    // A child's entry is their own; anybody else's waits to be told who it is for.
    let own = viewer.presentation == .child ? viewer.userID : nil
    _target = State(initialValue: asked.map { .new(day: $0, person: own) })
  }

  private static func days(from first: Date, to last: Date) -> Int {
    FamilyDay.calendar.dateComponents([.day], from: first, to: last).day ?? 0
  }

  private var wide: Bool { widthClass == .regular }
  private var child: Bool { viewer.presentation == .child }
  private var start: Date { FamilyDay.adding(days: offset, to: today) }

  private var loaded: Loaded? {
    if case .loaded(let loaded) = phase { return loaded }
    return nil
  }

  /// The one person whose week is drawn: a child's own, or the one chosen. Nil is everyone's.
  private var who: String? {
    guard child else { return chosen }
    return loaded?.people.first(where: \.isSelf)?.id ?? viewer.userID
  }

  private var title: String {
    if child { return familyText("calendar.myWeek") }
    guard let chosen, let person = loaded?.faces[chosen] else { return familyText("calendar.title") }
    return person.isSelf
      ? familyText("calendar.whose.headingYou") : familyText("calendar.whose.heading", ["name": person.said])
  }

  private var familyName: String {
    viewer.teamName.isEmpty ? familyText("calendar.title") : viewer.teamName
  }

  var body: some View {
    ScrollViewReader { proxy in
      NessieScreen(surface: .grouped, width: wide ? .full : .readable, onRefresh: { await load() }, content: {
        FamilyWeekRange(start: start, moveBy: { move(to: offset + $0) }, jump: { day in
          move(to: Self.days(from: today, to: FamilyDay.startOfDay(day)))
        })
        NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { week($0) })
      })
      .onChange(of: shown) { _, asked in
        withAnimation { proxy.scrollTo(asked.anchor, anchor: .top) }
      }
    }
    .navigationTitle(title)
    .toolbar {
      ToolbarItemGroup(placement: .topBarTrailing) {
        if offset != 0 {
          NessieButton(familyText("calendar.today"), variant: .plain, size: .compact) { move(to: 0) }
        }
        NessieIconButton(.plus, label: familyText("calendar.entry.open"), variant: .plain, size: .compact) {
          add(start)
        }
      }
    }
    .sheet(item: $target, onDismiss: clearAsked) { target in
      FamilyCalendarEntrySheet(
        api: api, target: target, familyCalendar: loaded.flatMap { FamilyWeek.familyCalendar($0.week) },
        familyName: familyName, people: loaded.map { FamilyWeek.roster($0.week) } ?? [], child: child
      ) { finish($0) }
    }
    .sheet(item: $facts) { entry in
      FamilyEventFactsSheet(entry: entry, owner: entry.userID.flatMap { loaded?.faces[$0]?.said }) { facts = nil }
    }
    .nessieToast($toast)
    .task(id: FamilyDay.key(start) + ":" + String(revision)) { await load() }
    .task(id: scenePhase) { await keepFresh() }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { refresh() }
    }
    .onChange(of: newEntryDay) { _, asked in
      guard let day = asked.flatMap({ FamilyDay.date(of: $0) }) else { return }
      askedCleared = false
      move(to: Self.days(from: today, to: FamilyWeek.rangeStart(start, showing: day)))
      selected = FamilyDay.key(day)
      target = .new(day: day, person: who)
    }
  }

  // MARK: - The seven days

  @ViewBuilder private func week(_ loaded: Loaded) -> some View {
    let days = loaded.days.map { $0.shown(for: who) }
    NessieTabStrip(
      selection: Binding(
        get: { selected },
        set: {
          settle()
          show($0)
        }),
      tabs: days.map { NessieTab($0.id, FamilyDay.weekdayAndDay($0.date), count: $0.entries.count) })
      .accessibilityElement(children: .contain)
      .accessibilityLabel(familyText("calendar.weekStrip"))
    if !child, loaded.people.count > 1 {
      FamilyWhoseWeek(people: loaded.people, chosen: chosen, choose: choose)
    }
    FamilyWeekFreshness(
      week: loaded.week, checkedAt: loaded.checkedAt, failed: checkFailed, checking: checking
    ) { revision += 1 }
    FamilyWeekAgenda(
      groups: groups(days), faces: loaded.faces, who: who, child: child, today: today,
      marked: added.map { "entry:" + $0.id }, wide: wide, add: add, open: open)
    if !viewer.supervised {
      FamilyCalendarSettingsRow(week: loaded.week, offersCalendar: offersCalendar == true, open: openSettings)
    }
  }

  /// Today and tomorrow always have a heading, so an empty one still says so.
  private func groups(_ days: [FamilyWeekDay]) -> [FamilyDayGroup] {
    FamilyWeek.groups(days, alwaysOpen: [FamilyDay.key(today), FamilyDay.key(FamilyDay.adding(days: 1, to: today))])
  }

  // MARK: - Presses

  /// "Added" and its mark stay until the next press anywhere else.
  private func settle() {
    added = nil
    toast = nil
  }

  private func move(to next: Int) {
    settle()
    guard next != offset else { return }
    // Other days' entries are never drawn under these dates.
    phase = .loading
    checkFailed = false
    offset = next
    selected = FamilyDay.key(FamilyDay.adding(days: next, to: today))
  }

  private func choose(_ person: String?) {
    settle()
    chosen = person
  }

  /// Takes the list to a day: its section, or its place in a line of empty days.
  private func show(_ day: String) {
    selected = day
    guard let loaded,
      let anchor = groups(loaded.days.map { $0.shown(for: who) }).first(where: { $0.holds(day) })?.id
    else { return }
    shown = Shown(anchor: anchor, count: shown.count + 1)
  }

  private func add(_ day: Date) {
    settle()
    target = .new(day: day, person: who)
  }

  private func open(_ entry: FamilyWeekEntry) {
    settle()
    if entry.kind == .entry {
      target = .existing(calendar: entry.calendar, event: entry.event)
    } else {
      facts = entry
    }
  }

  /// The address stops asking for a new entry, so coming back does not open it again.
  private func clearAsked() {
    guard newEntryDay != nil, !askedCleared else { return }
    askedCleared = true
    navigate(FamilyRoute.calendar)
  }

  private func finish(_ outcome: FamilyEntryOutcome) {
    target = nil
    switch outcome {
    case .cancelled:
      return
    case .changed:
      settle()
    case .added(let event):
      let day = FamilyDay.startOfDay(FamilyDay.instant(event["start"].text) ?? start)
      // The seven days move only when the new entry is outside them.
      let next = Self.days(from: today, to: FamilyWeek.rangeStart(start, showing: day))
      if next != offset {
        phase = .loading
        offset = next
      }
      // The chosen person stays unless that would hide what was just added.
      if let chosen, !event["everyone"].yes, !event["attendees"].items.contains(where: { $0.text == chosen }) {
        self.chosen = nil
      }
      added = event
      toast = NessieToast(
        familyText("calendar.added", ["day": FamilyDay.longDay(day)]), actionTitle: familyText("calendar.undo"),
        duration: 20
      ) { Task { await undo(event) } }
    }
    revision += 1
  }

  @MainActor private func undo(_ event: ChatValue) async {
    do {
      try await api.get("/api/v1/comms/calendars/events/" + ClientsLink.segment(event.id), "DELETE")
      guard api.isActive else { return }
      if added?.id == event.id { added = nil }
      revision += 1
    } catch {
      guard api.isActive else { return }
      toast = NessieToast(familyText("calendar.entry.failed"))
    }
  }

  // MARK: - Reads

  /// The days on screen are read again when the person comes back to them and every five minutes
  /// while they can be seen, so a screen left open overnight moves on to the new day.
  private func refresh() {
    let now = FamilyDay.startOfDay(Date())
    if now != today {
      today = now
      selected = FamilyDay.key(FamilyDay.adding(days: offset, to: now))
    }
    revision += 1
  }

  @MainActor private func keepFresh() async {
    guard scenePhase == .active else { return }
    while !Task.isCancelled {
      try? await Task.sleep(for: .seconds(5 * 60))
      guard !Task.isCancelled else { return }
      refresh()
    }
  }

  @MainActor private func offers() async -> Bool {
    if let offersCalendar { return offersCalendar }
    guard !viewer.supervised, let list = try? await api.get("/api/v1/comms/providers") else { return false }
    return list["providers"].items.contains { $0["available"].yes }
  }

  @MainActor private func load() async {
    let start = self.start
    let query = "?from=" + FamilyDay.iso(start) + "&to=" + FamilyDay.iso(FamilyDay.adding(days: 7, to: start))
    let path = "/api/v1/comms/calendar/team-week" + query
    if loaded == nil, let cached = api.cachedGet(path) {
      let people = FamilyFace.all(cached)
      phase = .loaded(Loaded(
        start: start, week: cached, days: FamilyWeek.layout(cached, start: start), people: people,
        faces: FamilyFace.byID(people), checkedAt: Date()))
    }
    checking = true
    defer { if !Task.isCancelled { checking = false } }
    do {
      async let connect = offers()
      let week = try await api.get(path, forceNetwork: true)
      let offered = await connect
      guard !Task.isCancelled, api.isActive, start == self.start else { return }
      offersCalendar = offered
      checkFailed = false
      let people = FamilyFace.all(week)
      phase = .loaded(Loaded(
        start: start, week: week, days: FamilyWeek.layout(week, start: start), people: people,
        faces: FamilyFace.byID(people), checkedAt: Date()))
      showAdded()
    } catch {
      guard !Task.isCancelled, api.isActive, start == self.start else { return }
      let status = (error as? ChatFailure)?.status ?? 0
      // Clear visible state on definitive access denial; retain on transient errors.
      if status != 403 && status != 404 && status != 410, let shown = loaded, shown.start == start {
        checkFailed = true
      } else {
        phase = .failed(familyText("calendar.weekError"))
      }
    }
  }

  /// A new entry: the list goes to its day once the days that hold it have been read.
  private func showAdded() {
    guard let added, shownAdded != added.id, let instant = FamilyDay.instant(added["start"].text)
    else { return }
    shownAdded = added.id
    show(FamilyDay.key(instant))
  }
}
