import NessieUI
import SwiftUI

/// What the team sees of the reader's own time: how much of their calendar, the hours they work, their days off.
struct ClientsCalendarAvailability: View {
  let api: ChatAPI
  let changed: () -> Void
  static let offKey = "person.timeOff"
  static let visibilityKey = "calendar.teamVisibility"

  @State private var zone = "UTC"
  @State private var days: [String: [String: String]] = [:]
  @State private var entries: [[String: String]] = []
  @State private var visibility = "busy"
  /// This visit gave the person their first hours, so the section says so.
  @State private var setForYou = false
  @State private var ready = false
  @State private var busy = false
  @State private var problem: String?
  @State private var failures = CalendarSaveFailures()
  @State private var showsHours = false
  @State private var showsOff = false
  @State private var start = ClientsCalendarClock.add(1, to: ClientsCalendarClock.local.startOfDay(for: Date()))
  @State private var end = ClientsCalendarClock.add(2, to: ClientsCalendarClock.local.startOfDay(for: Date()))
  private let choices = ["guests", "everything", "busy", "nothing"]

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if ready {
        NessieSection(footer: calendarText("calendarSharing.alwaysShown")) {
          PlanChoice(
            label: calendarText("calendarSharing.title"), value: visibility,
            options: choices.map {
              NessieOption(
                $0, calendarText("calendarSharing." + $0), detail: calendarText("calendarSharing." + $0 + "Help"))
            }, icon: .eye
          ) { value in save(Self.visibilityKey, value) { visibility = value } }
          PlanNote(calendarText("calendarSharing." + visibility + "Help")).padding(.vertical, NessieSpace.s12)
          warning(Self.visibilityKey, "calendarSharing.title")
        }
        NessieSection {
          NessieDisclosure(
            calendarText("hours.title"), detail: setForYou ? calendarText("hours.setForYou") : nil,
            isExpanded: $showsHours
          ) { hours }
          warning(ClientsCalendarHours.key, "hours.title")
          warning(ClientsCalendarHours.zoneKey, "hours.zone")
        }
        NessieSection {
          NessieDisclosure(calendarText("timeOff.title"), isExpanded: $showsOff) { timeOff }
          warning(Self.offKey, "timeOff.title")
        }
      } else if problem == nil {
        NessieSpinner(calendarText("loading"))
      }
      if let problem {
        NessieErrorState(problem, layout: .inline, retry: ready ? nil : { Task { await load() } })
      }
    }
    .disabled(busy)
    .planTask(api) { if !ready { await load() } }
  }

  @ViewBuilder private func warning(_ key: String, _ title: String) -> some View {
    if failures.contains(key) {
      NessieErrorState(calendarText(title) + " — " + calendarText("saveFailed"), layout: .inline)
    }
  }

  @ViewBuilder private var hours: some View {
    let names = ClientsCalendarClock.local.weekdaySymbols
    ForEach(Array(ClientsCalendarClock.weekdays.enumerated()), id: \.element) { index, key in
      NessieSwitchRow(names[(index + 1) % 7], isOn: Binding(get: { days[key] != nil }, set: {
        days[key] = $0 ? ["start": "09:00", "end": "17:00"] : nil
      }))
      if days[key] != nil {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: NessieSpace.s16) { spans(key) }
          VStack(spacing: NessieSpace.s8) { spans(key) }
        }
        .nessiePageMargin()
      }
    }
    // The person's time zone is held once: choosing one here chooses it everywhere.
    PlanChoice(
      label: calendarText("hours.zone"), value: zone,
      options: Set(TimeZone.knownTimeZoneIdentifiers + [zone]).sorted().map { NessieOption($0, $0) }, icon: .globe
    ) { value in save(ClientsCalendarHours.zoneKey, ["timeZone": value]) { zone = value } }
    if !validHours { NessieErrorState(calendarText("hours.invalid"), layout: .inline) }
    NessieButton(calendarText("nessie.save"), variant: .primary, fullWidth: true, isLoading: busy) {
      save(ClientsCalendarHours.key, ClientsCalendarHours.week(days)) {}
    }
    .disabled(!validHours)
    .padding(.vertical, NessieSpace.s12)
    .nessiePageMargin()
  }

  @ViewBuilder private func spans(_ key: String) -> some View {
    NessieDateField(calendarText("timeOff.from"), selection: clock(key, "start"), mode: .time)
    NessieDateField(calendarText("timeOff.until"), selection: clock(key, "end"), mode: .time)
  }

  @ViewBuilder private var timeOff: some View {
    PlanNote(calendarText("timeOff.shown")).padding(.vertical, NessieSpace.s8)
    ForEach(entries.filter { ending($0) > Date() }, id: \.self) { entry in
      if let start = ClientsCalendarClock.date(entry["start"] ?? ""), ending(entry) > start {
        HStack(spacing: NessieSpace.s0) {
          NessieListRow(PlanClock.away(start, ending(entry)), leading: .icon(.sun))
          NessieIconButton(.trash, label: calendarText("timeOff.remove")) {
            saveEntries(entries.filter { $0["id"] != entry["id"] })
          }
        }
      }
    }
    VStack(spacing: NessieSpace.s8) {
      NessieDateField(calendarText("timeOff.from"), selection: $start, mode: .dateTime)
      NessieDateField(calendarText("timeOff.until"), selection: $end, mode: .dateTime)
      if !validOff { NessieErrorState(calendarText("timeOff.invalid"), layout: .inline) }
      NessieButton(calendarText("timeOff.add"), icon: .plus, fullWidth: true, isLoading: busy) {
        let next = retained + [
          ["id": UUID().uuidString.lowercased(), "start": start.ISO8601Format(), "end": end.ISO8601Format()]
        ]
        saveEntries(next.sorted { ($0["start"] ?? "") < ($1["start"] ?? "") })
      }
      .disabled(!validOff || retained.count >= 50)
    }
    .padding(.vertical, NessieSpace.s12)
    .nessiePageMargin()
  }

  private func ending(_ entry: [String: String]) -> Date {
    ClientsCalendarClock.date(entry["end"] ?? "") ?? .distantPast
  }
  private var validOff: Bool { end > start && end.timeIntervalSince(start) <= 366 * 86400 }
  private var retained: [[String: String]] {
    entries.filter { ending($0) > Date().addingTimeInterval(-7 * 86400) }
  }
  private var validHours: Bool {
    !days.isEmpty && days.values.allSatisfy { ($0["start"] ?? "") < ($0["end"] ?? "") }
  }
  private func clock(_ day: String, _ field: String) -> Binding<Date> {
    Binding(get: {
      let fields = (days[day]?[field] ?? "09:00").split(separator: ":").compactMap { Int($0) }
      guard fields.count == 2 else { return Date() }
      let now = Date()
      return ClientsCalendarClock.local.date(bySettingHour: fields[0], minute: fields[1], second: 0, of: now) ?? now
    }, set: { value in
      let clock = ClientsCalendarClock.local.dateComponents([.hour, .minute], from: value)
      days[day]?[field] = String(format: "%02d:%02d", clock.hour ?? 0, clock.minute ?? 0)
    })
  }
  @MainActor private func load() async {
    do {
      let keys = [Self.visibilityKey, ClientsCalendarHours.key, ClientsCalendarHours.zoneKey, Self.offKey]
      let reply = try await api.get(ClientsCalendarHours.path(keys), forceNetwork: true)
      try Task.checkCancellation()
      let stored = ClientsCalendarHours.setting(Self.visibilityKey, in: reply)
      visibility = stored == .null ? "busy" : (choices.contains(stored.text) ? stored.text : "nothing")
      zone = ClientsCalendarHours.zone(in: reply)
      let hours = ClientsCalendarHours.setting(ClientsCalendarHours.key, in: reply)["days"]
      days = hours == .null ? ClientsCalendarHours.usualDays : [:]
      for key in ClientsCalendarClock.weekdays where hours[key] != .null {
        days[key] = ["start": hours[key]["start"].text, "end": hours[key]["end"].text]
      }
      entries = ClientsCalendarHours.setting(Self.offKey, in: reply)["entries"].items.map {
        ["id": $0.id, "start": $0["start"].text, "end": $0["end"].text]
      }
      problem = nil
      ready = true
      if await ClientsCalendarHours.startUsual(reply, api: api) {
        setForYou = true
        showsHours = true
        changed()
      }
    } catch { if !Task.isCancelled { problem = calendarReason(error, loading: true) } }
  }
  private func saveEntries(_ next: [[String: String]]) {
    let value: Any = next.isEmpty ? NSNull() as Any : ["entries": next] as Any
    save(Self.offKey, value) { entries = next }
  }
  private func save(_ key: String, _ value: Any, _ done: @escaping () -> Void) {
    guard !busy else { return }
    busy = true
    Task { @MainActor in
      defer { busy = false }
      do {
        try await ClientsCalendarHours.save(key, value, api: api)
        guard api.isActive else { return }
        done()
        failures.record(key, saved: true)
        changed()
      } catch {
        if api.isActive && !Task.isCancelled { failures.record(key, saved: false) }
      }
    }
  }
}
