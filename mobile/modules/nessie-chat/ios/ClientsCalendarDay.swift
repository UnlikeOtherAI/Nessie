import SwiftUI

struct ClientsCalendarDay: View {
  let day: Date
  let now: Date
  let people: [ChatValue]
  let calendars: [ChatValue]
  let focused: ChatValue?
  let slots: [Range<Date>]
  let openPerson: (ChatValue) -> Void
  let openEvent: (ChatValue, ChatValue?) -> Void
  let addEvent: (ChatValue) -> Void
  let meeting: (Date) -> Void
  private var range: Range<Date> { ClientsCalendarClock.dayRange(day) }

  var body: some View {
    Section(day.formatted(.dateTime.weekday(.wide).day().month())) {
      if focused == nil {
        let count = people.filter { $0["calendar"].text == "connected" }.count
        VStack(alignment: .leading, spacing: 5) {
          Text(calendarText("freeTime.title")).font(.headline)
          Text(calendarText(count == 0 ? "freeTime.nobody" : "freeTime.checked",
                            ["checked": String(count), "total": String(people.count)])).font(.caption)
          ClientsCalendarTimeline(day: day, events: [], free: slots, unknown: count == 0)
          ForEach(slots.filter { range.contains($0.lowerBound) }, id: \.lowerBound) { slot in
            Button(ClientsCalendarClock.times(slot)) { meeting(slot.lowerBound) }
              .buttonStyle(.borderless)
          }
        }
      }
      ForEach(calendars.filter { calendar in
        if let focused { return calendar.id == focused.id && calendar["kind"].text != "person" }
        return calendar["kind"].text != "person"
      }, id: \.id) { calendar in
        VStack(alignment: .leading, spacing: 8) {
          HStack {
            Text(calendarName(calendar)).font(.headline)
            Spacer()
            if calendar["canChange"].yes {
              Button { addEvent(calendar) } label: { Image(systemName: "plus.circle") }
                .accessibilityLabel(calendarText("nessie.addEventTo", ["name": calendarName(calendar)]))
            }
          }
          ClientsCalendarTimeline(day: day, events: calendar["events"].items)
          eventRows(calendar["events"].items, calendar: calendar)
        }.buttonStyle(.borderless)
      }
      ForEach(people.filter(inFocus), id: \.self) { person in
        VStack(alignment: .leading, spacing: 6) {
          Button(calendarPerson(person)) { openPerson(person) }.font(.headline)
          if range.contains(now), let status = ClientsCalendarClock.status(person, now: now) {
            Text(status).font(.subheadline)
          }
          if let state = ["hidden": "row.hidden", "not_connected": "row.notConnected",
                          "unavailable": "row.unavailable", "needs_permission": "row.needsPermission"][person["calendar"].text] {
            Text(calendarText(state)).font(.caption).foregroundStyle(.secondary)
          }
          ClientsCalendarTimeline(day: day, events: person["events"].items, away: person["timeOff"].items,
            hours: person["workingHours"], unknown: person["calendar"].text != "connected")
          if person["workingHours"] != .null {
            let hours = ClientsCalendarClock.working(person["workingHours"], within: range)
            if hours.isEmpty { Text(calendarText("notWorking")).font(.caption) }
            ForEach(hours, id: \.lowerBound) { interval in
              Label(time(interval), systemImage: "clock").font(.caption)
            }
            if let zone = TimeZone(identifier: person["workingHours"]["timeZone"].text), zone != .current {
              Text(zone.identifier.replacingOccurrences(of: "_", with: " ")).font(.caption)
            }
          }
          ForEach(person["timeOff"].items.filter(onDay), id: \.self) { entry in
            if let interval = ClientsCalendarClock.range(entry) {
              Label(calendarText("away") + " · " + time(interval.clamped(to: range)), systemImage: "moon").font(.subheadline)
            }
          }
          eventRows(person["events"].items, calendar: nil)
        }.buttonStyle(.borderless)
      }
    }
  }
  private func inFocus(_ person: ChatValue) -> Bool {
    guard let focused else { return true }
    if focused["kind"].text == "person" { return person["self"].yes }
    return focused["events"].items.contains { event in
      event["everyone"].yes || event["attendees"].items.contains(person["userId"])
    }
  }
  private func onDay(_ event: ChatValue) -> Bool { ClientsCalendarClock.range(event)?.overlaps(range) == true }
  private func time(_ interval: Range<Date>) -> String {
    DateIntervalFormatter.localizedString(from: interval.lowerBound, to: interval.upperBound, dateStyle: .none, timeStyle: .short)
  }
  private func eventRows(_ events: [ChatValue], calendar: ChatValue?) -> some View {
    ForEach(events.filter(onDay).sorted { $0["start"].text < $1["start"].text }, id: \.self) { event in
      Button {
        if let own = calendars.first(where: { $0["mine"].yes }),
          let original = own["events"].items.first(where: { $0.id == event.id }) {
          openEvent(original, own)
        } else { openEvent(event, calendar) }
      } label: {
        HStack {
          Capsule().fill(event["away"].yes ? Color.orange : event["free"].yes ? .green : .accentColor).frame(width: 4)
          VStack(alignment: .leading) {
            Text(Self.title(event)).foregroundStyle(.primary)
            if let interval = ClientsCalendarClock.range(event) {
              Text(event["allDay"].yes ? calendarText("allDay") : time(interval.clamped(to: range)))
                .font(.caption).foregroundStyle(.secondary)
            }
          }
        }
      }
    }
  }
  static func title(_ event: ChatValue) -> String {
    if !event["title"].text.isEmpty { return event["title"].text }
    return calendarText(event["away"].yes ? "away" : event["free"].yes ? "free" : "busy")
  }
}

struct ClientsCalendarDetails: View {
  let event: ChatValue
  let people: [ChatValue]
  let visible: [ChatValue]
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      List {
        if let range = ClientsCalendarClock.range(event) {
          Text(ClientsCalendarClock.times(range))
        }
        if event["allDay"].yes { Text(calendarText("allDay")) }
        if event["free"].yes { Text(calendarText("details.markedFree")) }
        else if event["title"] == .null { Text(calendarText("details.busyOnly")) }
        if event["online"].yes { Label(calendarText("card.online"), systemImage: "video") }
        if !event["location"].text.isEmpty { Label(event["location"].text, systemImage: "mappin") }
        if event["everyone"].yes { Text(calendarText("nessie.event.everyoneNamed")) }
        let named = event["attendees"].items + event["people"].items
        ForEach(people.filter { named.contains($0["userId"]) }, id: \.self) { Text(calendarPerson($0)) }
        let meeting = event["meeting"].text
        if !meeting.isEmpty {
          let others = visible.filter { person in
            person["events"].items.contains { $0["meeting"].text == meeting && $0.id != event.id }
          }.map(calendarPerson)
          if !others.isEmpty { Text(calendarText("details.alsoIn", ["names": others.joined(separator: ", ")])) }
        }
        ForEach(event["guests"].items.indices, id: \.self) { i in
          HStack {
            Text(event["guests"].items[i].text)
            if event["guestReplies"].items.indices.contains(i) {
              Spacer()
              Text(calendarText("card.reply." + event["guestReplies"].items[i].text)).foregroundStyle(.secondary)
            }
          }
        }
        if event["moreGuests"].count > 0 { Text("+\(event["moreGuests"].count)") }
        if !event["notes"].text.isEmpty { Text(event["notes"].text) }
      }
      .navigationTitle(ClientsCalendarDay.title(event)).navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .confirmationAction) { Button { dismiss() } label: { Image(systemName: "xmark") } } }
    }
  }
}
