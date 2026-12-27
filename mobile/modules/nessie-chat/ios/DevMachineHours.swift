import SwiftUI

extension DevClock {
  /// Monday first, in the language the app speaks.
  static var weekdayNames: [String] {
    var names = Calendar(identifier: .gregorian)
    names.locale = chatLocale()
    let symbols = names.standaloneWeekdaySymbols
    return [1, 2, 3, 4, 5, 6, 0].map { symbols.indices.contains($0) ? symbols[$0] : "" }
  }
}

/// A week of hours: a switch per day, a start and an end, and the zone. It holds no
/// state and saves nothing: the owner decides when a change is stored.
struct DevWeekHoursFields: View {
  @EnvironmentObject private var palette: ChatPalette
  let week: DevWeekHours
  /// What a day with no hours says in place of its times.
  let offLabel: String
  let disabled: Bool
  let change: (DevWeekHours) -> Void
  @State private var choosingZone = false

  private func set(_ day: String, _ value: DevDayHours?) {
    var next = week
    next.hours[day] = value
    change(next)
  }

  private func time(_ day: String, _ value: DevDayHours, end: Bool) -> Binding<Date> {
    Binding(
      get: { DevClock.date(end ? value.end : value.start) },
      set: { next in
        var hours = value
        if end { hours.end = DevClock.time(next) } else { hours.start = DevClock.time(next) }
        set(day, hours)
      })
  }

  var body: some View {
    let names = DevClock.weekdayNames
    ForEach(Array(DevWeekHours.days.enumerated()), id: \.element) { index, day in
      let value = week.hours[day]
      VStack(alignment: .leading, spacing: 6) {
        Toggle(names[index], isOn: Binding(
          get: { value != nil },
          set: { set(day, $0 ? DevDayHours(start: "09:00", end: "17:00") : nil) }
        ))
        if let value {
          HStack(spacing: 8) {
            DatePicker(
              devText("availability.from", ["day": names[index]]), selection: time(day, value, end: false),
              displayedComponents: .hourAndMinute)
            Text("–").accessibilityHidden(true)
            DatePicker(
              devText("availability.until", ["day": names[index]]), selection: time(day, value, end: true),
              displayedComponents: .hourAndMinute)
            Spacer(minLength: 0)
          }
          .labelsHidden()
          .environment(\.timeZone, DevClock.zone)
        } else {
          Text(offLabel).font(.footnote).foregroundStyle(palette.textMuted)
        }
      }
      .disabled(disabled)
    }
    Button { choosingZone = true } label: {
      LabeledContent(devText("availability.zone"), value: week.timeZone.replacingOccurrences(of: "_", with: " "))
    }
    .disabled(disabled)
    .sheet(isPresented: $choosingZone) {
      DevTimeZoneSheet(current: week.timeZone) { zone in
        var next = week
        next.timeZone = zone
        change(next)
      }
      .environment(\.colorScheme, palette.contentScheme)
      .tint(palette.link)
    }
  }
}

private struct DevTimeZoneSheet: View {
  @Environment(\.dismiss) private var dismiss
  let current: String
  let choose: (String) -> Void
  @State private var query = ""

  private var zones: [String] {
    let known = TimeZone.knownTimeZoneIdentifiers
    let all = known.contains(current) ? known : [current] + known
    let wanted = query.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: " ", with: "_")
    return wanted.isEmpty ? all : all.filter { $0.localizedCaseInsensitiveContains(wanted) }
  }

  var body: some View {
    NavigationStack {
      ThemedList {
        ForEach(zones, id: \.self) { zone in
          Button {
            choose(zone)
            dismiss()
          } label: {
            HStack {
              Text(zone.replacingOccurrences(of: "_", with: " ")).foregroundStyle(.primary)
              Spacer()
              if zone == current { Image(systemName: "checkmark").accessibilityHidden(true) }
            }
          }
          .accessibilityAddTraits(zone == current ? .isSelected : [])
        }
      }
      .searchable(text: $query)
      .navigationTitle(devText("availability.zone"))
      .navigationBarTitleDisplayMode(.inline)
    }
  }
}
