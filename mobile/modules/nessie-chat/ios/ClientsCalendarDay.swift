import NessieUI
import SwiftUI

/// One day of the team: when everybody is free, then each calendar and each person, drawn as hours and told as rows.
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
  private var shared: [ChatValue] {
    calendars.filter { calendar in
      calendar["kind"].text != "person" && (focused == nil || calendar.id == focused?.id)
    }
  }

  var body: some View {
    NessieSectionHeader(PlanClock.long(day))
    if focused == nil { freeTime }
    ForEach(shared, id: \.id, content: calendar)
    ForEach(people.filter { Self.holds(focused, $0) }, id: \.self, content: person)
  }

  private var freeTime: some View {
    let count = people.filter { $0["calendar"].text == "connected" }.count
    return NessieSection {
      NessieListRow(
        calendarText("freeTime.title"),
        subtitle: calendarText(count == 0 ? "freeTime.nobody" : "freeTime.checked", [
          "checked": String(count), "total": String(people.count)
        ]), leading: .icon(.calendarClock, tone: .success))
      timeline(ClientsCalendarTimeline(day: day, events: [], free: slots, meeting: meeting))
      let shown = slots.filter { $0.overlaps(range) }.map { $0.clamped(to: range) }
      if !shown.isEmpty {
        NessieChipStrip {
          ForEach(shown, id: \.lowerBound) { slot in
            NessieChip(time(slot)) { meeting(slot.lowerBound) }
          }
        }
        .padding(.vertical, NessieSpace.s8)
      }
    }
  }

  private func calendar(_ calendar: ChatValue) -> some View {
    NessieSection {
      HStack(spacing: NessieSpace.s0) {
        NessieListRow(planCalendarName(calendar), leading: .icon(.calendar), isEmphasized: true)
        if calendar["canChange"].yes {
          NessieIconButton(
            .plus, label: calendarText("nessie.addEventTo", ["name": planCalendarName(calendar)])
          ) { addEvent(calendar) }
        }
      }
      timeline(ClientsCalendarTimeline(
        day: day, events: calendar["events"].items, openEvent: { openEvent($0, calendar) }))
      events(calendar["events"].items, calendar: calendar)
    }
  }

  private func person(_ person: ChatValue) -> some View {
    let status = range.contains(now) ? ClientsCalendarClock.status(person, now: now) : nil
    let about = [status, Self.reason(person), hours(person)].compactMap { $0 }
    return NessieSection {
      NessieListRow(
        calendarPerson(person), subtitle: about.isEmpty ? nil : about.joined(separator: "\n"),
        leading: .avatar(NessieAvatar(name: person.label)), accessory: .chevron, isEmphasized: true, subtitleLines: 6
      ) { openPerson(person) }
      timeline(ClientsCalendarTimeline(
        day: day, events: person["events"].items, away: person["timeOff"].items, hours: person["workingHours"],
        openEvent: { openEvent($0, nil) }))
      ForEach(person["timeOff"].items.filter(onDay), id: \.self) { entry in
        if let interval = ClientsCalendarClock.range(entry) {
          NessieListRow(
            calendarText("away"), subtitle: time(interval.clamped(to: range)), leading: .icon(.sun, tone: .warning))
        }
      }
      events(person["events"].items, calendar: nil)
    }
  }

  /// The hours the person works on this day, and where, when that is not where the reader is.
  private func hours(_ person: ChatValue) -> String? {
    guard person["workingHours"] != .null else { return nil }
    let working = ClientsCalendarClock.working(person["workingHours"], within: range)
    guard !working.isEmpty else { return calendarText("notWorking") }
    let zone = TimeZone(identifier: person["workingHours"]["timeZone"].text)
    let place = zone == nil || zone == .current ? nil : zone?.identifier.replacingOccurrences(of: "_", with: " ")
    return (working.map(time) + [place].compactMap { $0 }).joined(separator: " · ")
  }

  private func timeline(_ timeline: ClientsCalendarTimeline) -> some View {
    timeline.padding(.vertical, NessieSpace.s8).nessiePageMargin()
  }

  /// Whether a person is shown beside the one calendar on screen: its events name them.
  static func holds(_ focused: ChatValue?, _ person: ChatValue) -> Bool {
    guard let focused else { return true }
    if focused["kind"].text == "person" { return person["self"].yes }
    return focused["events"].items.contains { event in
      event["everyone"].yes || event["attendees"].items.contains(person["userId"])
    }
  }
  /// Why a person's own calendar says nothing here.
  static func reason(_ person: ChatValue) -> String? {
    ["hidden": "row.hidden", "not_connected": "row.notConnected", "unavailable": "row.unavailable",
     "needs_permission": "row.needsPermission"][person["calendar"].text].map { calendarText($0) }
  }
  private func onDay(_ event: ChatValue) -> Bool { ClientsCalendarClock.range(event)?.overlaps(range) == true }
  private func time(_ interval: Range<Date>) -> String {
    ClientsCalendarClock.times(interval, includingDate: false)
  }

  private func events(_ events: [ChatValue], calendar: ChatValue?) -> some View {
    ForEach(events.filter(onDay).sorted { $0["start"].text < $1["start"].text }, id: \.self) { event in
      let interval = ClientsCalendarClock.range(event).map { time($0.clamped(to: range)) }
      NessieListRow(
        Self.title(event), subtitle: event["allDay"].yes ? calendarText("allDay") : interval,
        leading: .dot(ClientsCalendarLegend.tone(event)), accessory: .chevron
      ) { openEvent(event, calendar) }
    }
  }

  static func title(_ event: ChatValue) -> String {
    if !event["title"].text.isEmpty { return event["title"].text }
    return calendarText(event["away"].yes ? "away" : event["free"].yes ? "free" : "busy")
  }
}

/// Everything a connected calendar's event says to this reader. It is changed where it is kept.
struct ClientsCalendarDetails: View {
  let event: ChatValue
  let people: [ChatValue]
  let visible: [ChatValue]

  private var facts: [String] {
    var facts: [String] = []
    if event["free"].yes {
      facts.append(calendarText("details.markedFree"))
    } else if event["title"] == .null {
      facts.append(calendarText("details.busyOnly"))
    }
    if event["online"].yes { facts.append(calendarText("card.online")) }
    if event["everyone"].yes { facts.append(calendarText("nessie.event.everyoneNamed")) }
    let meeting = event["meeting"].text
    let others = meeting.isEmpty ? [] : visible.filter { person in
      person["events"].items.contains { $0["meeting"].text == meeting && $0.id != event.id }
    }.map(calendarPerson)
    if !others.isEmpty { facts.append(calendarText("details.alsoIn", ["names": others.joined(separator: ", ")])) }
    return facts
  }

  var body: some View {
    let named = event["attendees"].items + event["people"].items
    let replies = event["guestReplies"].items
    NessieSection {
      NessieListRow(PlanClock.whole(event), leading: .icon(.clock))
      if !event["location"].text.isEmpty {
        NessieListRow(event["location"].text, leading: .icon(.pin), titleLines: 4)
      }
      ForEach(facts, id: \.self) { NessieListRow($0, leading: .icon(.info), titleLines: 4) }
      ForEach(people.filter { named.contains($0["userId"]) }, id: \.self) { person in
        NessieListRow(calendarPerson(person), leading: .avatar(NessieAvatar(name: person.label)))
      }
      ForEach(Array(event["guests"].items.enumerated()), id: \.offset) { index, guest in
        NessieListRow(
          guest.text, leading: .icon(.person),
          accessory: replies.indices.contains(index)
            ? .value(calendarText("card.reply." + replies[index].text)) : .none)
      }
      if event["moreGuests"].count > 0 { NessieListRow("+\(event["moreGuests"].count)", leading: .icon(.users)) }
    }
    if !event["notes"].text.isEmpty { PlanNote(event["notes"].text) }
  }
}
