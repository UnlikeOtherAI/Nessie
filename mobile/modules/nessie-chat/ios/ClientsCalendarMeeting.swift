import NessieUI
import SwiftUI

/// A time offered for a meeting, with whoever the address that opened the page already names.
struct ClientsCalendarMeetingDraft: Identifiable {
  let id = UUID()
  let start: Date
  let end: Date
  var guests = ""
}

/// Arranges a meeting on the reader's own connected calendar and invites its guests.
struct ClientsCalendarMeeting: View {
  let api: ChatAPI
  let draft: ClientsCalendarMeetingDraft
  /// The people on screen: their addresses are the guests it starts with.
  let people: [ChatValue]
  /// How many were invited, or nil when the sheet was left.
  let close: (Int?) -> Void
  let accounts: () -> Void
  /// The most a meeting takes (`MEETING_MAX_GUESTS`).
  private static let mostGuests = 100
  @State private var title = ""
  @State private var start: Date
  @State private var end: Date
  @State private var place = ""
  @State private var addresses: [String: String] = [:]
  @State private var guestText: String?
  @State private var problem: String?
  @State private var refusal: String?
  @State private var busy = false
  @State private var loadingGuests: Bool
  @State private var access: CalendarMeetingAccess = .checking
  @State private var attempt = 0

  init(
    api: ChatAPI, draft: ClientsCalendarMeetingDraft, people: [ChatValue], close: @escaping (Int?) -> Void,
    accounts: @escaping () -> Void
  ) {
    self.api = api
    self.draft = draft
    self.people = people
    self.close = close
    self.accounts = accounts
    _start = State(initialValue: draft.start)
    _end = State(initialValue: draft.end)
    _loadingGuests = State(initialValue: people.contains { !$0["self"].yes })
  }

  private var others: [ChatValue] { people.filter { !$0["self"].yes } }
  private var filled: String {
    (others.compactMap { addresses[$0["userId"].text] } + [draft.guests]).filter { !$0.isEmpty }.joined(separator: ", ")
  }
  private var guests: [String] {
    var seen = Set<String>()
    let separators = CharacterSet(charactersIn: ",;").union(.whitespacesAndNewlines)
    return (guestText ?? filled).components(separatedBy: separators)
      .filter { !$0.isEmpty && seen.insert($0.lowercased()).inserted }
  }
  private var said: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }
  /// The length moves with the start, so a later start never ends before it began.
  private var starts: Binding<Date> {
    Binding(get: { start }, set: { next in
      if end >= start { end = next.addingTimeInterval(end.timeIntervalSince(start)) }
      start = next
    })
  }

  var body: some View {
    NessieSheetScaffold(
      calendarText("schedule.title"),
      confirm: access == .ready ? NessieSheetAction(
        calendarText("schedule.create"), disabled: loadingGuests || said.isEmpty || end <= start, isLoading: busy,
        action: create) : nil,
      onClose: { if !busy { close(nil) } },
      content: {
        switch access {
        case .checking: NessieSpinner(calendarText("schedule.title"))
        case .failed: NessieErrorState(calendarText("schedule.accessFailed")) { attempt += 1 }
        case .unavailable: NessieNotice(calendarText("schedule.noProvider"), tone: .warning).nessiePageMargin()
        case .setup(let reason): setup(reason)
        case .ready: fields.disabled(busy)
        }
      })
      .interactiveDismissDisabled(busy || !said.isEmpty)
      .task(id: attempt) { await checkAccess() }
  }

  @MainActor private func checkAccess() async {
    guard access != .ready else { return }
    access = .checking
    do {
      let answer = try await api.get("/api/v1/comms/calendar/meetings/access", forceNetwork: true)
      guard api.isActive, !Task.isCancelled else { return }
      access = CalendarMeetingAccess(answer)
      if access == .ready && loadingGuests { await loadGuests() }
    } catch {
      if api.isActive && !Task.isCancelled { access = .failed }
    }
  }

  private func setup(_ reason: String) -> some View {
    NessieNotice(calendarText("schedule.refusal." + reason), tone: .warning) {
      NessieButton(calendarText("schedule.openAccounts"), size: .compact, action: accounts)
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var fields: some View {
    if let problem { NessieErrorState(problem, layout: .inline) }
    if let refusal { setup(refusal) }
    NessieFormField(calendarText("nessie.event.title"), isRequired: true) {
      NessieTextField(calendarText("nessie.event.title"), text: $title)
    }
    .nessiePageMargin()
    NessieSection {
      NessieDateField(calendarText("nessie.event.start"), selection: starts, mode: .dateTime)
      NessieDateField(calendarText("nessie.event.end"), selection: $end, mode: .dateTime)
    }
    NessieFormField(calendarText("nessie.event.place")) {
      NessieTextField(calendarText("nessie.event.place"), text: $place)
    }
    .nessiePageMargin()
    NessieFormField(calendarText("schedule.guests"), help: calendarText("schedule.guestsHelp")) {
      NessieTextArea(
        calendarText("schedule.guests"),
        text: Binding(get: { guestText ?? filled }, set: { guestText = $0 }))
        .keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
        .disabled(loadingGuests)
    }
    .nessiePageMargin()
    let missing = others.filter { addresses[$0["userId"].text] == nil }.map(calendarPerson)
    if loadingGuests {
      NessieSpinner(calendarText("loading"))
    } else if !missing.isEmpty, guestText == nil {
      NessieNotice(calendarText("schedule.noAddress", ["names": missing.joined(separator: ", ")])).nessiePageMargin()
    }
    if refusal == nil { PlanNote(calendarText("schedule.howItWorks")) }
  }

  @MainActor private func loadGuests() async {
    defer { loadingGuests = false }
    var result: [String: String] = [:]
    do {
      var cursor: String?
      var seen = Set<String>()
      for _ in 0..<50 {
        let page = try await api.page(ClientsLink.api(
          "/api/v1/identity/team/members", ["status": "ACTIVE", "limit": "100", "cursor": cursor]))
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

  private func create() {
    guard access == .ready, !loadingGuests, !busy else { return }
    problem = nil
    refusal = nil
    guard guests.count <= Self.mostGuests, guests.allSatisfy(MailAddressParser.isValidEmail) else {
      problem = calendarText("schedule.guestsInvalid", ["max": String(Self.mostGuests)])
      return
    }
    busy = true
    Task { @MainActor in
      defer { busy = false }
      do {
        var body: [String: Any] = [
          "title": said, "start": start.ISO8601Format(), "end": end.ISO8601Format(), "guests": guests
        ]
        if !place.isEmpty { body["location"] = place }
        let invited = try await api.get("/api/v1/comms/calendar/meetings", "POST", body)["invited"].count
        if api.isActive { close(invited) }
      } catch {
        guard api.isActive, !Task.isCancelled else { return }
        if let failure = error as? ChatFailure, failure.code == "CALENDAR_NOT_WRITABLE",
          let reason = CalendarMeetingAccess.refusal(failure.details["reason"].text) {
          refusal = reason
        } else {
          problem = calendarText("schedule.failed")
        }
      }
    }
  }
}
