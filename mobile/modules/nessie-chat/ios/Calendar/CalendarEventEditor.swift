import NessieUI
import SwiftUI

/// What the event sheet opens on: a new event as it was asked for, or, with its `detail`, the one being changed.
struct PlanStart: Identifiable {
  let id = UUID()
  let form: PlanForm
  let detail: ChatValue?

  init(_ form: PlanForm, detail: ChatValue? = nil) {
    self.form = form
    self.detail = detail
  }
}

extension View {
  /// Adds or changes an event over this page. `saved` is told which one it was.
  func planEditor(_ start: Binding<PlanStart?>, api: ChatAPI, saved: @escaping (String) -> Void) -> some View {
    sheet(item: start) { asked in
      CalendarEventEditor(api: api, start: asked) { id in
        start.wrappedValue = nil
        if let id { saved(id) }
      }
    }
  }
}

/// Add or change anything on a calendar kept in Nessie: what it is, when, where and who, then whatever else it needs.
struct CalendarEventEditor: View {
  static let scopes = ["one", "following", "all"]

  let api: ChatAPI
  let start: PlanStart
  /// Called with the event that was saved, or with nil when the sheet was left.
  let close: (String?) -> Void
  @StateObject private var store: PlanStore
  @StateObject private var trial = PlanTrial()
  @State private var form: PlanForm
  @State private var scope = "one"
  @State private var keepPlace = false
  @State private var problem: String?
  /// The people, crews, places and vehicles to choose from do not depend on the day, so they are read once.
  private let path: String

  init(api: ChatAPI, start: PlanStart, close: @escaping (String?) -> Void) {
    self.api = api
    self.start = start
    self.close = close
    _store = StateObject(wrappedValue: PlanStore(api))
    _form = State(initialValue: start.form)
    path = PlanAPI.schedule(
      ClientsCalendarClock.dayRange(ClientsCalendarClock.local.startOfDay(for: start.form.start)))
  }

  private var event: ChatValue? { start.detail?["event"] }
  private var plan: PlanAround? { store[path].map { PlanAround(schedule: $0) } }
  private var personal: Bool { plan?.personal(form) ?? (form.calendar == "mine") }
  private var fields: PlanFields {
    PlanFields(
      kind: form.kind, personal: personal,
      leg: event?["shiftId"].text.isEmpty == false ? event?["leg"].text : nil)
  }
  private var mayDraft: Bool { !personal && !fields.ofShift && event?["draft"].yes != false }
  /// Words for a place somebody who plans could keep, so the next shift there only has to choose it.
  private var keepsPlace: Bool {
    fields.editableEnd && plan?.canPlan == true && form.place.isEmpty
      && !form.location.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }
  private var trying: [String: ChatValue]? { plan == nil ? nil : form.trying(event, personal: personal) }
  private var confirm: NessieSheetAction {
    NessieSheetAction(
      planText(mayDraft ? "save.publish" : event == nil ? "save.add" : "save.save"),
      disabled: plan == nil || store.busy != nil, isLoading: store.busy == "event"
    ) { save(draft: false) }
  }

  var body: some View {
    NessieSheetScaffold(
      planText((event == nil ? "new." : "edit.") + form.kind), confirm: confirm,
      onClose: { if store.busy == nil { close(nil) } },
      content: {
        if let plan {
          if let said = store.problem ?? problem.map({ planText("problem." + $0) }) {
            NessieErrorState(said, layout: .inline)
          }
          content(plan).disabled(store.busy != nil)
        } else if store.failed(path) {
          NessieErrorState(planText("error")) { store.revision += 1 }
        } else {
          NessieSpinner(planText("loading"))
        }
      })
      .interactiveDismissDisabled(store.busy != nil || form != start.form)
      .onChange(of: ObjectIdentifier(api), initial: true) { store.bind(api) }
      .planTask(api, id: store.revision) {
        store.bind(api)
        await store.load(path)
      }
      .planTask(api, id: trying) { await trial.ask(trying, answers: event?["answers"] ?? .null, api: api) }
      .onChange(of: form) { problem = nil }
  }

  @ViewBuilder private func content(_ plan: PlanAround) -> some View {
    if event == nil {
      let kinds = ["event", "shift", "journey", "block"].filter {
        $0 != "shift" || plan.canPlan || form.kind == "shift"
      }
      // Chips, for four names do not fit beside each other on a phone in every language.
      NessieChipStrip {
        ForEach(kinds, id: \.self) { kind in
          NessieChip(planText("kind." + kind), isSelected: kind == form.kind) { form = plan.with(kind: kind, form) }
        }
      }
      .accessibilityElement(children: .contain)
      .accessibilityLabel(planText("kind.label"))
    }
    EventBasics(form: $form, plan: plan, fields: fields)
    if keepsPlace { NessieSwitchRow(planText("place.keep"), isOn: $keepPlace) }
    if fields.people || fields.ofShift && !form.attendees.isEmpty {
      EventNamed(form: $form, plan: plan, fields: fields)
    }
    // Beside who and when, which is what puts it right.
    if !trial.checks.isEmpty {
      NessieSection(planText("check.label")) {
        PlanChecks(
          checks: trial.checks, events: trial.events, people: plan.people, bookables: plan.bookables,
          reader: api.userID)
      }
    }
    if fields.headcount {
      PlanNumber(label: planText("field.headcount"), text: $form.headcount, help: planText("field.headcountHelp"))
      PlanNumber(label: planText("field.break"), text: $form.breakMinutes)
    }
    if !fields.ofShift { EventExtras(api: api, form: $form, plan: plan, fields: fields) }
    calendars(plan)
    if event?["seriesId"].text.isEmpty == false {
      NessieSection(planText("scope.ask")) {
        ForEach(Self.scopes, id: \.self) { name in
          NessieChoiceRow(planText("scope." + name), isSelected: name == scope) { scope = name }
        }
      }
    }
    if mayDraft {
      NessieButton(planText("save.draft"), fullWidth: true) { save(draft: true) }.nessiePageMargin()
    }
  }

  /// Which calendar keeps it, while there is more than one the reader may write to.
  @ViewBuilder private func calendars(_ plan: PlanAround) -> some View {
    let kept = plan.calendars.filter { $0["canChange"].yes }.map { NessieOption($0.id, planCalendarName($0)) }
    let own = plan.own == nil ? [NessieOption("mine", planText("calendar.mine"))] : []
    let shifts = plan.canPlan && plan.shifts == "schedule"
      ? [NessieOption("schedule", planText("calendar.schedule"))] : []
    let options = kept + own + shifts
    if !fields.ofShift, options.count > 1 {
      NessieSection(footer: personal ? planText("calendar.mineHelp") : nil) {
        PlanChoice(label: planText("field.calendar"), value: form.calendar, options: options, icon: .calendar) {
          form = plan.with(calendar: $0, form)
        }
      }
    }
  }

  private func save(draft: Bool) {
    problem = form.problem(personal: personal)
    guard problem == nil else { return }
    store.run("event") {
      var ready = form
      if keepPlace, keepsPlace {
        let name = ready.location.trimmingCharacters(in: .whitespacesAndNewlines)
        ready.place = try await api.get(PlanAPI.things + "/places", "POST", ["name": String(name.prefix(120))]).id
        ready.location = ""
        // Kept once: a second try after a failure chooses it instead of making it again.
        form = ready
      }
      close(try await send(ready, draft: draft))
      return nil
    }
  }

  @MainActor private func send(_ ready: PlanForm, draft: Bool) async throws -> String {
    guard let event else {
      let body = ready.body(personal: personal, draft: draft).mapValues(\.json)
      let path = PlanAPI.calendars + "/" + ClientsLink.segment(ready.calendar) + "/events"
      return try await api.get(path, "POST", body).id
    }
    let patch = ready.patch(
      from: start.form, personal: personal, scope: scope, publish: !draft && !fields.ofShift && event["draft"].yes)
    if !patch.isEmpty { try await api.get(PlanAPI.event(event.id), "PATCH", patch.mapValues(\.json)) }
    return event.id
  }
}

/// What it is called, when it is and where.
private struct EventBasics: View {
  @Binding var form: PlanForm
  let plan: PlanAround
  let fields: PlanFields

  var body: some View {
    let mode: NessieDateMode = form.allDay ? .date : .dateTime
    if !fields.ofShift {
      NessieFormField(planText("field.title"), isRequired: true) {
        NessieTextField(planText("example." + form.kind), text: $form.title)
      }
      .nessiePageMargin()
    }
    NessieSection {
      if !fields.ofShift { NessieSwitchRow(planText("allDay"), isOn: $form.allDay) }
      if fields.editableStart {
        NessieDateField(planText("field.start"), selection: Binding(get: { form.start }, set: { next in
          if fields.editableEnd { form.move(to: next) } else { form.start = next }
        }), mode: mode)
      }
      if fields.editableEnd { NessieDateField(planText("field.end"), selection: $form.end, mode: mode) }
    }
    if fields.from && fields.editableStart {
      PlanPlace(label: planText("field.from"), plan: plan, place: form.fromPlace, location: form.fromLocation) {
        form.fromPlace = $0
        form.fromLocation = $1
      }
    }
    if fields.editableEnd {
      PlanPlace(
        label: planText(fields.from ? "field.to" : "field.place"), plan: plan, place: form.place,
        location: form.location
      ) {
        form.place = $0
        form.location = $1
      }
    }
    if fields.from { PlanNumber(label: planText("field.distance"), text: $form.km) }
  }
}

/// A place the team keeps, or words for anywhere else.
struct PlanPlace: View {
  let label: String
  let plan: PlanAround
  let place: String
  let location: String
  let set: (_ place: String, _ location: String) -> Void

  var body: some View {
    if !plan.places.isEmpty {
      NessieSection {
        PlanChoice(
          label: label, value: place, options: planOptions(plan.places, detail: "address", icon: .pin),
          none: planText("place.elsewhere"), icon: .pin
        ) { set($0, $0.isEmpty ? location : "") }
      }
    }
    if place.isEmpty {
      NessieFormField(label) {
        NessieTextField(planText("place.write"), text: Binding(get: { location }, set: { set("", $0) }))
      }
      .nessiePageMargin()
    }
  }
}

/// Who it is for: a crew, named people, or everyone, and who leads.
private struct EventNamed: View {
  @Binding var form: PlanForm
  let plan: PlanAround
  let fields: PlanFields

  private func options(_ people: [ChatValue]) -> [NessieOption<String>] {
    planPeople(people, reader: "")
  }

  var body: some View {
    let named = form.everyone ? plan.people : plan.people.filter { form.attendees.contains($0["userId"].text) }
    NessieSection(planText("field.people")) {
      if fields.crew, !plan.crews.isEmpty {
        PlanChoice(
          label: planText("field.crew"), value: form.crew, options: planOptions(plan.crews), none: planText("none"),
          icon: .users
        ) { form = plan.with(crew: $0, form) }
      }
      if form.kind == "event" { NessieSwitchRow(planText("field.everyone"), isOn: $form.everyone) }
      if fields.people && !form.everyone {
        PlanChoices(
          label: planText("field.who"), values: form.attendees, options: options(plan.people),
          none: planText("field.addPerson"), icon: .person
        ) { chosen in
          form.attendees = chosen
          if !chosen.contains(form.lead) { form.lead = "" }
        }
      }
      if let lead = fields.lead, !named.isEmpty {
        PlanChoice(
          label: planText(lead), value: form.lead, options: options(named), none: planText("none"), icon: .flag
        ) { form.lead = $0 }
      }
      if fields.away { NessieSwitchRow(planText("field.away"), isOn: $form.away) }
    }
  }
}
