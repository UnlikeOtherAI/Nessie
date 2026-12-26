import SwiftUI

struct ClientsCalendarDraft: Identifiable {
  let id = UUID()
  var calendar: ChatValue?
  var event: ChatValue = .null
  let start: Date
  let end: Date
  var guests: String = ""
  var meeting: Bool { calendar == nil }
}

struct ClientsCalendarEventEditor: View {
  let api: ChatAPI
  let draft: ClientsCalendarDraft
  let calendars: [ChatValue]
  let people: [ChatValue]
  let saved: (Int?) -> Void
  let accounts: () -> Void
  /// The most a meeting takes (`MEETING_MAX_GUESTS`).
  private static let mostGuests = 100
  @Environment(\.dismiss) private var dismiss
  @State private var calendarID: String
  @State private var title: String
  @State private var start: Date
  @State private var end: Date
  @State private var allDay: Bool
  @State private var place: String
  @State private var notes: String
  @State private var away: Bool
  @State private var everyone: Bool
  @State private var attendees: Set<String>
  @State private var addresses: [String: String] = [:]
  @State private var guestText: String?
  @State private var problem: String?
  @State private var refusal: String?
  @State private var busy = false
  @State private var loadingGuests: Bool
  @State private var confirming = false

  init(api: ChatAPI, draft: ClientsCalendarDraft, calendars: [ChatValue], people: [ChatValue],
       saved: @escaping (Int?) -> Void, accounts: @escaping () -> Void) {
    self.api = api
    self.draft = draft
    self.calendars = calendars
    self.people = people
    self.saved = saved
    self.accounts = accounts
    let event = draft.event
    _calendarID = State(initialValue: draft.calendar?.id ?? "")
    _title = State(initialValue: event["title"].text)
    _allDay = State(initialValue: event["allDay"].yes)
    _start = State(initialValue: draft.start)
    // All-day events have an exclusive end on the wire and an inclusive last day in the editor.
    _end = State(initialValue: event["allDay"].yes ? draft.end.addingTimeInterval(-1) : draft.end)
    _place = State(initialValue: event["location"].text)
    _notes = State(initialValue: event["notes"].text)
    _away = State(initialValue: event["away"].yes)
    _everyone = State(initialValue: event["everyone"].yes)
    _attendees = State(initialValue: Set(event["attendees"].items.map(\.text)))
    _loadingGuests = State(initialValue: draft.meeting && people.contains { !$0["self"].yes })
  }

  private var personal: Bool { calendars.first { $0.id == calendarID }?["kind"].text == "person" }
  private var existing: Bool { draft.event != .null }
  private var from: Date { allDay ? ClientsCalendarClock.local.startOfDay(for: start) : start }
  private var until: Date {
    allDay ? ClientsCalendarClock.add(1, to: ClientsCalendarClock.local.startOfDay(for: end)) : end
  }
  private var others: [ChatValue] { people.filter { !$0["self"].yes } }
  private var filled: String {
    (others.compactMap { addresses[$0["userId"].text] } + [draft.guests]).filter { !$0.isEmpty }.joined(separator: ", ")
  }
  private var guests: [String] {
    var seen = Set<String>()
    return (guestText ?? filled).components(separatedBy: CharacterSet(charactersIn: ",;").union(.whitespacesAndNewlines))
      .filter { !$0.isEmpty && seen.insert($0.lowercased()).inserted }
  }

  var body: some View {
    NavigationStack {
      ThemedForm {
        if !draft.meeting {
          Picker(calendarText("nessie.event.calendar"), selection: $calendarID) {
            ForEach(calendars, id: \.id) { Text(calendarName($0)).tag($0.id) }
          }.disabled(existing)
        }
        Section {
          TextField(calendarText("nessie.event.title"), text: $title)
          if !draft.meeting { Toggle(calendarText("nessie.event.allDay"), isOn: $allDay) }
          DatePicker(calendarText("nessie.event.start"), selection: $start, displayedComponents: allDay ? [.date] : [.date, .hourAndMinute])
          DatePicker(calendarText("nessie.event.end"), selection: $end, displayedComponents: allDay ? [.date] : [.date, .hourAndMinute])
          TextField(calendarText("nessie.event.place"), text: $place)
        }
        if draft.meeting {
          Section(calendarText("schedule.guests")) {
            TextField(calendarText("schedule.guests"), text: Binding(get: { guestText ?? filled }, set: { guestText = $0 }), axis: .vertical)
              .keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
            Text(calendarText("schedule.guestsHelp"))
            let missing = others.filter { addresses[$0["userId"].text] == nil }.map(calendarPerson)
            if loadingGuests { ProgressView() }
            else if !missing.isEmpty && guestText == nil {
              Text(calendarText("schedule.noAddress", ["names": missing.joined(separator: ", ")]))
            }
            Text(calendarText("schedule.howItWorks"))
          }
        } else {
          if !personal {
            Section(calendarText("nessie.event.people")) {
              Toggle(calendarText("nessie.event.everyone"), isOn: $everyone)
              if !everyone {
                ForEach(people, id: \.self) { person in
                  let id = person["userId"].text
                  Toggle(calendarPerson(person), isOn: Binding(get: { attendees.contains(id) }, set: {
                    if $0 { attendees.insert(id) } else { attendees.remove(id) }
                  }))
                }
              }
              Toggle(calendarText("nessie.event.away"), isOn: $away)
              Text(calendarText("nessie.event.peopleHelp"))
            }
          }
          TextField(calendarText("nessie.event.notes"), text: $notes, axis: .vertical)
        }
        if let problem {
          Text(problem).foregroundStyle(.red)
        }
        if let refusal {
          Text(calendarText("schedule.refusal." + refusal)).foregroundStyle(.red)
          Button(calendarText("schedule.openAccounts"), action: accounts)
        }
        Button(calendarText(draft.meeting ? "schedule.create" : "nessie.event.save")) { submit() }
          .disabled(loadingGuests || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || until <= from)
        if existing {
          Button(calendarText("nessie.event.remove"), role: .destructive) { confirming = true }
            .confirmationDialog(calendarText("nessie.event.removeAsk"), isPresented: $confirming, titleVisibility: .visible) {
              Button(calendarText("nessie.remove"), role: .destructive) { submit(removing: true) }
            }
        }
      }
      .disabled(busy)
      .navigationTitle(calendarText(draft.meeting ? "schedule.title" : existing ? "nessie.event.edit" : "nessie.event.new"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(calendarText("nessie.cancel")) { dismiss() }.disabled(busy) }
      }
    }
    .interactiveDismissDisabled(busy)
    .task { if loadingGuests { await loadGuests() } }
  }

  @MainActor private func loadGuests() async {
    defer { loadingGuests = false }
    var result: [String: String] = [:]
    do {
      var cursor: String?
      var seen = Set<String>()
      for _ in 0..<50 {
        var path = URLComponents()
        path.path = "/api/v1/identity/team/members"
        path.queryItems = [.init(name: "status", value: "ACTIVE"), .init(name: "limit", value: "100")]
        if let cursor { path.queryItems?.append(.init(name: "cursor", value: cursor)) }
        let page = try await api.page(path.string!)
        for person in page["data"]["items"].items where !person["email"].text.isEmpty {
          result[person["userId"].text] = person["email"].text
        }
        guard page["meta"]["hasMore"].yes else { break }
        let next = page["meta"]["nextCursor"].text
        guard !next.isEmpty && seen.insert(next).inserted else { break }
        cursor = next
      }
    } catch {
      guard api.isActive && !Task.isCancelled else { return }
      if let users = try? await api.get("/api/v1/identity/users") {
        for person in users.items where !person["email"].text.isEmpty { result[person.id] = person["email"].text }
      }
    }
    if !Task.isCancelled { addresses = result }
  }

  private func submit(removing: Bool = false) {
    guard !busy else { return }
    problem = nil
    refusal = nil
    if draft.meeting, guests.count > Self.mostGuests || !guests.allSatisfy(MailAddressParser.isValidEmail) {
      problem = calendarText("schedule.guestsInvalid", ["max": String(Self.mostGuests)])
      return
    }
    busy = true
    Task { @MainActor in
      defer { busy = false }
      do {
        var body: [String: Any] = ["title": title.trimmingCharacters(in: .whitespacesAndNewlines),
                                   "start": from.ISO8601Format(), "end": until.ISO8601Format()]
        if !place.isEmpty { body["location"] = place }
        var invited: Int?
        if draft.meeting {
          body["guests"] = guests
          invited = try await api.get("/api/v1/comms/calendar/meetings", "POST", body)["invited"].count
        } else {
          body["allDay"] = allDay
          body["everyone"] = !personal && everyone
          body["away"] = !personal && away
          body["attendees"] = personal || everyone ? [] : attendees.sorted()
          if !notes.isEmpty { body["notes"] = notes }
          if existing {
            try await api.get("/api/v1/comms/calendars/events/" + draft.event.id, removing ? "DELETE" : "PUT", removing ? nil : body)
          } else {
            try await api.get("/api/v1/comms/calendars/" + calendarID + "/events", "POST", body)
          }
        }
        guard api.isActive else { return }
        saved(invited)
      } catch {
        guard api.isActive, !Task.isCancelled else { return }
        if draft.meeting, let failure = error as? ChatFailure, failure.code == "CALENDAR_NOT_WRITABLE",
          ["not_connected", "needs_permission", "needs_reauthorization", "ambiguous"].contains(failure.details["reason"].text) {
          refusal = failure.details["reason"].text
        } else {
          problem = draft.meeting ? calendarText("schedule.failed") : calendarReason(error)
        }
      }
    }
  }
}
