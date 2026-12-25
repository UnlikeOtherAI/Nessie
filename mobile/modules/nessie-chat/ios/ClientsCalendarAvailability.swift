import SwiftUI

struct ClientsCalendarAvailability: View {
  let api: ChatAPI
  /// This visit gave the person their first hours, so the section says so.
  let setForYou: Bool
  let changed: () -> Void
  static let offKey = "person.timeOff"
  static let visibilityKey = "calendar.teamVisibility"

  @State private var zone = "UTC"
  @State private var days: [String: [String: String]] = [:]
  @State private var entries: [[String: String]] = []
  @State private var visibility = "busy"
  @State private var ready = false
  @State private var busy = false
  @State private var problem: String?
  @State private var start = ClientsCalendarClock.add(1, to: ClientsCalendarClock.local.startOfDay(for: Date()))
  @State private var end = ClientsCalendarClock.add(2, to: ClientsCalendarClock.local.startOfDay(for: Date()))
  private let choices = ["guests", "everything", "busy", "nothing"]

  var body: some View {
    Group {
      if ready {
        Section {
          Picker(calendarText("calendarSharing.title"), selection: Binding(get: { visibility }, set: { value in
            save(Self.visibilityKey, value) { visibility = value }
          })) {
            ForEach(choices, id: \.self) { Text(calendarText("calendarSharing." + $0)).tag($0) }
          }
          Text(calendarText("calendarSharing." + visibility + "Help"))
          Text(calendarText("calendarSharing.alwaysShown"))
        }
        Section {
          if setForYou { Text(calendarText("hours.setForYou")).font(.subheadline) }
          DisclosureGroup(calendarText("hours.title")) {
            ForEach(ClientsCalendarClock.weekdays.indices, id: \.self) { index in
              let key = ClientsCalendarClock.weekdays[index]
              let name = ClientsCalendarClock.local.weekdaySymbols[(index + 1) % 7]
              Toggle(name, isOn: Binding(get: { days[key] != nil }, set: {
                days[key] = $0 ? ["start": "09:00", "end": "17:00"] : nil
              }))
              if days[key] != nil {
                DatePicker(calendarText("timeOff.from"), selection: clock(key, "start"), displayedComponents: .hourAndMinute)
                DatePicker(calendarText("timeOff.until"), selection: clock(key, "end"), displayedComponents: .hourAndMinute)
              }
            }
            // The person's time zone is held once: choosing one here chooses it everywhere.
            Picker(calendarText("hours.zone"), selection: Binding(get: { zone }, set: { value in
              save(ClientsCalendarHours.zoneKey, ["timeZone": value]) { zone = value }
            })) {
              ForEach(Array(Set(TimeZone.knownTimeZoneIdentifiers + [zone])).sorted(), id: \.self) { Text($0).tag($0) }
            }
            if !validHours { Text(calendarText("hours.invalid")) }
            Button(calendarText("nessie.save")) {
              save(ClientsCalendarHours.key, ClientsCalendarHours.week(days)) {}
            }.disabled(!validHours)
          }
        }
        Section {
          DisclosureGroup(calendarText("timeOff.title")) {
            Text(calendarText("timeOff.shown"))
            ForEach(entries.filter { (ClientsCalendarClock.date($0["end"] ?? "") ?? .distantPast) > Date() }, id: \.self) { entry in
              if let start = ClientsCalendarClock.date(entry["start"] ?? ""),
                let end = ClientsCalendarClock.date(entry["end"] ?? ""), end > start {
                HStack {
                  Text(ClientsCalendarClock.times(start..<end))
                  Spacer()
                  Button(calendarText("timeOff.remove"), role: .destructive) {
                    saveEntries(entries.filter { $0["id"] != entry["id"] })
                  }
                }
              }
            }
            DatePicker(calendarText("timeOff.from"), selection: $start)
            DatePicker(calendarText("timeOff.until"), selection: $end)
            Button(calendarText("timeOff.add")) {
              let next = retained + [["id": UUID().uuidString.lowercased(), "start": start.ISO8601Format(), "end": end.ISO8601Format()]]
              saveEntries(next.sorted { ($0["start"] ?? "") < ($1["start"] ?? "") })
            }.disabled(!validOff || retained.count >= 50)
            if !validOff { Text(calendarText("timeOff.invalid")) }
          }
        }
      }
      if !ready && problem == nil {
        ProgressView(calendarText("loading")).task { await load() }
      }
      if let problem {
        Text(problem).foregroundStyle(.red)
        if !ready { Button(calendarText("tryAgain")) { Task { await load() } } }
      }
    }
    .disabled(busy)
  }

  private var validOff: Bool { end > start && end.timeIntervalSince(start) <= 366 * 86400 }
  private var retained: [[String: String]] {
    entries.filter { (ClientsCalendarClock.date($0["end"] ?? "") ?? .distantPast) > Date().addingTimeInterval(-7 * 86400) }
  }
  private var validHours: Bool {
    !days.isEmpty && days.values.allSatisfy { ($0["start"] ?? "") < ($0["end"] ?? "") }
  }
  private func clock(_ day: String, _ field: String) -> Binding<Date> {
    Binding(get: {
      let fields = (days[day]?[field] ?? "09:00").split(separator: ":").compactMap { Int($0) }
      guard fields.count == 2 else { return Date() }
      return ClientsCalendarClock.local.date(bySettingHour: fields[0], minute: fields[1], second: 0, of: Date()) ?? Date()
    }, set: { value in
      let clock = ClientsCalendarClock.local.dateComponents([.hour, .minute], from: value)
      days[day]?[field] = String(format: "%02d:%02d", clock.hour!, clock.minute!)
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
        problem = nil
        changed()
      } catch { problem = calendarText("saveFailed") }
    }
  }
}
