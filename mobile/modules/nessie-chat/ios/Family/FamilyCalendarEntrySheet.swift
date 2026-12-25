import NessieUI
import SwiftUI

/// How the entry sheet ended: left alone, an entry changed or removed, or a new one written
/// (the event as the server holds it, so the page can show it and take it back).
enum FamilyEntryOutcome {
  case cancelled
  case changed
  case added(ChatValue)
}

/// An entry of the family's calendar, in the order a family says it: what, when, who it is for,
/// where, and the rest behind More. The calendar is the team's own, kept in Nessie
/// (docs/standards/nessie-calendars.md): a new entry goes on the family's calendar, which the
/// first entry makes when the family has none. Who is never filled in silently: the form waits
/// for an answer, unless the page was showing one person's week or a child adds to their own.
/// An entry the reader may not change is shown with its fields closed.
struct FamilyCalendarEntrySheet: View {
  let api: ChatAPI
  let target: FamilyEntryTarget
  /// The calendar a new entry goes on; nil until the family has one.
  let familyCalendar: ChatValue?
  let familyName: String
  /// Everybody in the family (`userId`, `displayName`, `self`): an entry can be for any of them.
  let people: [ChatValue]
  /// A child adds to their own week and is told who will see it.
  let child: Bool
  /// Called once.
  let onClose: (FamilyEntryOutcome) -> Void

  @State private var draft: FamilyEntryDraft
  @State private var refused: FamilyEntryDraft.Problem?
  @State private var failed = false
  @State private var saving = false
  @State private var confirmRemove = false
  @State private var showsMore: Bool

  init(
    api: ChatAPI, target: FamilyEntryTarget, familyCalendar: ChatValue?, familyName: String,
    people: [ChatValue], child: Bool, onClose: @escaping (FamilyEntryOutcome) -> Void
  ) {
    self.api = api
    self.target = target
    self.familyCalendar = familyCalendar
    self.familyName = familyName
    self.people = people
    self.child = child
    self.onClose = onClose
    let draft: FamilyEntryDraft
    switch target {
    case .new(let day, let person): draft = FamilyEntryDraft(day: day, person: person)
    case .existing(_, let event): draft = FamilyEntryDraft(event: event)
    }
    _draft = State(initialValue: draft)
    // What is already filled in is never hidden.
    _showsMore = State(initialValue: draft.hasLastDay || !draft.notes.isEmpty)
  }

  private var existing: (calendar: ChatValue, event: ChatValue)? {
    if case .existing(let calendar, let event) = target { return (calendar, event) }
    return nil
  }

  private var readOnly: Bool { existing.map { !$0.calendar["canChange"].yes } ?? false }
  /// A person's own calendar names nobody: its entries are that person's time.
  private var personal: Bool { existing?.calendar["kind"].text == "person" }
  private var today: Date { FamilyDay.startOfDay(Date()) }

  private var title: String {
    if readOnly { return draft.title.isEmpty ? familyText("calendar.untitled") : draft.title }
    return familyText(existing == nil ? "calendar.entry.newTitle" : "calendar.entry.editTitle")
  }

  private var confirm: NessieSheetAction? {
    guard !readOnly else { return nil }
    return NessieSheetAction(
      familyText(existing == nil ? "calendar.entry.add" : "calendar.entry.save"), disabled: saving,
      isLoading: saving
    ) { Task { await save() } }
  }

  var body: some View {
    NessieSheetScaffold(title, confirm: confirm, onClose: { onClose(.cancelled) }, content: {
      if readOnly { NessieNotice(familyText("calendar.entry.readOnly")).nessiePageMargin() }
      if failed { FamilyRefusalLine(text: familyText("calendar.entry.failed")) }
      Group {
        NessieFormField(
          familyText("calendar.entry.what"), isRequired: true,
          error: refused == .title ? familyText("calendar.entry.titleRequired") : nil
        ) {
          NessieTextField(
            familyText("calendar.entry.whatPlaceholder"), text: $draft.title, hasError: refused == .title)
        }
        .nessiePageMargin()
        when
        if !personal { who }
        NessieFormField(familyText("calendar.entry.where")) {
          NessieTextField(familyText("calendar.entry.where"), text: $draft.location)
        }
        .nessiePageMargin()
        more
      }
      .disabled(readOnly || saving)
      if existing != nil, !readOnly {
        NessieButton(
          familyText("calendar.entry.remove"), icon: .trash, variant: .plain, destructive: true, fullWidth: true
        ) { confirmRemove = true }
        .disabled(saving)
        .nessiePageMargin()
      }
    })
    .interactiveDismissDisabled(saving)
    .nessieConfirm(
      familyText("calendar.entry.removeAsk"), isPresented: $confirmRemove,
      confirmTitle: familyText("calendar.entry.remove"), cancelTitle: familyText("calendar.entry.keep")
    ) { Task { await remove() } }
    .onChange(of: draft.day) { _, day in
      if draft.lastDay < day { draft.lastDay = day }
    }
    // The end keeps its distance from a start that moves, so it never lands before it unasked.
    .onChange(of: draft.start) { before, after in
      draft.end = draft.end.addingTimeInterval(after.timeIntervalSince(before))
    }
    .onChange(of: draft) { _, _ in
      // An answer takes its own complaint away.
      if refused == .title, !draft.title.trimmingCharacters(in: .whitespaces).isEmpty { refused = nil }
      if refused == .who, draft.whoChosen { refused = nil }
    }
  }

  /// Today, Tomorrow or a day; the whole day until a time is asked for, then a start and an end.
  @ViewBuilder private var when: some View {
    NessieSectionHeader(familyText("calendar.entry.when"))
    NessieChipStrip {
      NessieChip(familyText("calendar.today"), isSelected: draft.day == today) { draft.day = today }
      NessieChip(
        familyText("calendar.tomorrow"), isSelected: draft.day == FamilyDay.adding(days: 1, to: today)
      ) { draft.day = FamilyDay.adding(days: 1, to: today) }
    }
    if refused == .time { FamilyRefusalLine(text: familyText("calendar.entry.timeInvalid")) }
    NessieSection {
      NessieDateField(familyText("calendar.entry.day"), selection: $draft.day, mode: .date)
        .padding(.horizontal, NessieSpace.s16)
      NessieSwitchRow(familyText("calendar.allDay"), icon: .clock, isOn: Binding(
        get: { !draft.timed }, set: { draft.timed = !$0 }))
      if draft.timed {
        NessieDateField(familyText("calendar.entry.from"), selection: $draft.start, mode: .time)
          .padding(.horizontal, NessieSpace.s16)
        NessieDateField(familyText("calendar.entry.until"), selection: $draft.end, mode: .time)
          .padding(.horizontal, NessieSpace.s16)
      }
    }
  }

  private func name(_ person: ChatValue) -> String {
    person["self"].yes ? familyText("calendar.people.you") : FamilyWeek.firstName(person["displayName"].text)
  }

  /// A child's entry is theirs, and says who will see it. Anybody else says who it is for:
  /// everyone, or the people chosen. Nothing is chosen until somebody presses.
  @ViewBuilder private var who: some View {
    if child {
      let others = people.filter { !$0["self"].yes }.map { FamilyWeek.firstName($0["displayName"].text) }
      if !others.isEmpty, !readOnly {
        let seen = familyText("calendar.entry.audience", ["names": familyList(others)])
        let yours = existing == nil ? [familyText("calendar.entry.yours")] : []
        NessieNotice((yours + [seen]).joined(separator: " ")).nessiePageMargin()
      }
    } else {
      if refused == .who { FamilyRefusalLine(text: familyText("calendar.entry.whoRequired")) }
      let colours = FamilyColour.byID(people)
      NessieSection(familyText("calendar.entry.who")) {
        FamilyColourMarked([nil]) {
          NessieChoiceRow(
            familyText("calendar.entry.everyone"), kind: .multiple,
            isSelected: draft.whoChosen && draft.people.isEmpty
          ) {
            draft.people = []
            draft.whoChosen = true
          }
        }
        ForEach(people, id: \ChatValue.["userId"].text) { person in
          let id = person["userId"].text
          FamilyColourMarked([colours[id]]) {
            NessieChoiceRow(name(person), kind: .multiple, isSelected: draft.people.contains(id)) {
              if draft.people.contains(id) { draft.people.remove(id) } else { draft.people.insert(id) }
              // Taking the last person away leaves the question open again.
              draft.whoChosen = !draft.people.isEmpty
            }
          }
        }
      }
    }
  }

  /// What most entries never need: a last day and a note.
  private var more: some View {
    NessieDisclosure(familyText("calendar.entry.more"), isExpanded: $showsMore) {
      if refused == .lastDay { FamilyRefusalLine(text: familyText("calendar.entry.lastDayInvalid")) }
      NessieSection(footer: familyText("calendar.entry.lastDayHelp")) {
        NessieSwitchRow(familyText("calendar.entry.lastDay"), isOn: $draft.hasLastDay)
        if draft.hasLastDay {
          NessieDateField(
            familyText("calendar.entry.lastDay"), selection: $draft.lastDay, mode: .date,
            in: draft.day...Date.distantFuture)
            .padding(.horizontal, NessieSpace.s16)
        }
      }
      NessieFormField(familyText("calendar.entry.note")) {
        NessieTextArea(familyText("calendar.entry.note"), text: $draft.notes, minLines: 2, maxLines: 6)
      }
      .nessiePageMargin()
    }
  }

  @MainActor private func save() async {
    guard !readOnly else { return }
    let body: [String: Any]
    switch draft.write(personal: personal) {
    case .success(let event): body = event
    case .failure(let problem):
      refused = problem.problem
      if problem.problem == .lastDay { showsMore = true }
      return
    }
    refused = nil
    failed = false
    saving = true
    defer { saving = false }
    do {
      if let existing {
        try await api.get(
          "/api/v1/comms/calendars/events/" + ClientsLink.segment(existing.event.id), "PUT", body)
        guard api.isActive else { return }
        onClose(.changed)
      } else {
        var calendar = familyCalendar?.id ?? ""
        if calendar.isEmpty {
          calendar = try await api.get("/api/v1/comms/calendars", "POST", ["kind": "team", "name": familyName]).id
        }
        guard !calendar.isEmpty else { throw URLError(.badServerResponse) }
        let event = try await api.get(
          "/api/v1/comms/calendars/" + ClientsLink.segment(calendar) + "/events", "POST", body)
        guard api.isActive else { return }
        onClose(.added(event))
      }
    } catch {
      guard api.isActive else { return }
      failed = true
    }
  }

  @MainActor private func remove() async {
    guard let existing, !readOnly else { return }
    saving = true
    defer { saving = false }
    do {
      try await api.get("/api/v1/comms/calendars/events/" + ClientsLink.segment(existing.event.id), "DELETE")
      guard api.isActive else { return }
      onClose(.changed)
    } catch {
      guard api.isActive else { return }
      failed = true
    }
  }
}
