import NessieUI
import SwiftUI

/// One event (`/calendar/events/:id`): everything it says and is linked to, what it asks of the reader, and, for
/// somebody who plans it, changing it.
struct CalendarEventPage: View {
  let api: ChatAPI
  let eventID: String
  let navigate: (String) -> Void
  let back: () -> Void
  @StateObject private var store: PlanStore
  @State private var editing: PlanStart?
  @State private var removing = false

  init(api: ChatAPI, eventID: String, navigate: @escaping (String) -> Void, back: @escaping () -> Void) {
    self.api = api
    self.eventID = eventID
    self.navigate = navigate
    self.back = back
    _store = StateObject(wrappedValue: PlanStore(api))
  }

  private var path: String { PlanAPI.event(eventID) }
  private var detail: ChatValue { store[path] ?? .null }
  private var event: ChatValue { detail["event"] }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await store.load(path) }) {
      if store.gone(path) {
        NessieEmptyState(planText("resource.gone"), message: planText("resource.goneHelp"), icon: .calendar)
      } else {
        NessieLoadState(store.phase(path), skeleton: .detail, retry: { store.revision += 1 }, content: page)
      }
    }
    .navigationTitle(event["title"].text.isEmpty ? planText("kind.event") : event["title"].text)
    .toolbar {
      NessieBarItems {
        if detail["canChange"].yes {
          NessieIconButton(.pencil, label: planText("edit.edit")) {
            editing = PlanForm(detail: detail).map { PlanStart($0, detail: detail) }
          }
        }
      }
    }
    .planFresh(store, api: api, key: path) { await store.load(path) }
    .planEditor($editing, api: api) { id in
      // A copy opens as its own page; a change is read again on this one.
      if id == eventID { store.revision += 1 } else { navigate(CalendarPlan.address(event: id)) }
    }
    .modifier(RemoveEvent(event: event, isPresented: $removing, remove: remove))
  }

  @ViewBuilder private func page(_ detail: ChatValue) -> some View {
    if store.tried != "remove", let problem = store.problem { NessieErrorState(problem, layout: .inline) }
    if event["draft"].yes {
      let ofShift = !event["shiftId"].text.isEmpty
      NessieNotice(planText(ofShift ? "draftJourneyNote" : "draftNote")) {
        if detail["canChange"].yes, !ofShift {
          NessieButton(
            planCount("publish.publish", 1), variant: .primary, size: .compact, isLoading: store.busy == "publish"
          ) {
            store.run("publish") {
              try await api.get(path, "PATCH", ["draft": false])
              return planCount("publish.done", 1)
            }
          }
          .disabled(store.busy != nil)
        }
      }
      .nessiePageMargin()
    }
    OwnStanding(detail: detail, reader: api.userID, store: store)
    let checks = CalendarPlan.listed(detail["checks"].items)
    if !checks.isEmpty {
      NessieSection(planText("check.label")) {
        PlanChecks(
          checks: checks, events: detail["against"].items, people: detail["people"].items,
          bookables: detail["bookables"].items, reader: api.userID, opens: "otherEventId", navigate: navigate)
      }
    }
    CalendarEventFacts(api: api, detail: detail, navigate: navigate)
    if detail["canChange"].yes {
      // At the end of a long page, where nobody would see it said at the top.
      if store.tried == "remove", let problem = store.problem { NessieErrorState(problem, layout: .inline) }
      VStack(spacing: NessieSpace.s8) {
        if event["shiftId"].text.isEmpty {
          NessieButton(planText("edit.duplicate"), icon: .copy, fullWidth: true, action: duplicate)
        }
        NessieButton(planText("edit.remove"), icon: .trash, destructive: true, fullWidth: true) { removing = true }
      }
      .disabled(store.busy != nil)
      .nessiePageMargin()
    }
  }

  /// The same event again, once: a copy of one of a series is not a second series.
  private func duplicate() {
    guard var form = PlanForm(detail: detail) else { return }
    form.repeats = PlanForm(kind: form.kind, calendar: form.calendar, start: form.start, end: form.end).repeats
    editing = PlanStart(form)
  }

  private func remove(_ scope: String) {
    store.run("remove", again: false) {
      try await api.get(ClientsLink.api(path, ["scope": scope]), "DELETE")
      // The event is gone, so its page is too: back to where it was opened from.
      back()
      return nil
    }
  }
}

/// Asks before removing, and which of its repeats go.
private struct RemoveEvent: ViewModifier {
  let event: ChatValue
  @Binding var isPresented: Bool
  let remove: (String) -> Void

  func body(content: Content) -> some View {
    let title = planText("edit.removeAsk", ["title": event["title"].text])
    let quiet = event["draft"].yes || event["kind"].text == "block"
    let message = planText(quiet ? "edit.removeQuiet" : "edit.removeTold")
    if event["seriesId"].text.isEmpty {
      content.nessieConfirm(
        title, isPresented: $isPresented, message: message, confirmTitle: planText("edit.remove"),
        cancelTitle: planText("cancel")
      ) { remove("one") }
    } else {
      content.nessieSheet(title, isPresented: $isPresented) {
        PlanNote(message)
        NessieSection(planText("scope.askRemove")) {
          ForEach(CalendarEventEditor.scopes, id: \.self) { scope in
            NessieListRow(planText("scope." + scope), destructive: true) {
              isPresented = false
              remove(scope)
            }
          }
        }
      }
    }
  }
}

/// What this shift asks of the reader, with its next step: whether they can, then that they have started and
/// finished. For somebody who is not on it while it still needs people, taking a place.
private struct OwnStanding: View {
  /// How long before a shift its people are offered to say they have started.
  private static let startWithin: TimeInterval = 12 * 3600

  let detail: ChatValue
  let reader: String
  @ObservedObject var store: PlanStore
  @State private var declining = false
  @State private var why = ""

  private var event: ChatValue { detail["event"] }
  private var standing: String? { CalendarPlan.standing(event, reader) }
  private var taking: Bool { detail["canTake"].yes && !detail["canAnswer"].yes }
  private var soon: Bool {
    ClientsCalendarClock.date(event["start"].text).map { $0.timeIntervalSinceNow < Self.startWithin } ?? false
  }
  private var tone: NessieTone {
    switch standing {
    case "accepted", "started", "finished": return .success
    case "declined": return .warning
    default: return .info
    }
  }

  var body: some View {
    if !event["draft"].yes, detail["canAnswer"].yes || detail["canTake"].yes {
      NessieNotice(
        planText(taking ? "answer.needsPeople" : standing.map { "answer.is." + $0 } ?? "answer.ask"), tone: tone
      ) {
        NessieButtonRow { steps }.disabled(store.busy != nil)
      }
      .nessiePageMargin()
      .nessieSheet(
        planText("answer.whyTitle"), isPresented: $declining,
        confirm: NessieSheetAction(planText("answer.cannot"), isLoading: store.busy == "answer") {
          let note = why.trimmingCharacters(in: .whitespacesAndNewlines)
          let said = note.isEmpty ? [:] : ["note": String(note.prefix(500))]
          send("answer", said.merging(["answer": "declined"]) { $1 })
        }
      ) {
        PlanNote(planText("answer.whyHelp"))
        NessieFormField(planText("answer.why")) { NessieTextField(planText("answer.why"), text: $why) }
          .nessiePageMargin()
        if let problem = store.problem { NessieErrorState(problem, layout: .inline) }
      }
    }
  }

  @ViewBuilder private var steps: some View {
    if taking {
      step("answer.take", primary: true) { send("take", [:]) }
    } else if standing == "finished" {
      step("answer.undo") { send("progress", ["progress": "reset"]) }
    } else if standing == "started" {
      step("answer.finish", primary: true) { send("progress", ["progress": "finished"]) }
      step("answer.undo") { send("progress", ["progress": "reset"]) }
    } else if standing == "accepted" {
      if soon { step("answer.start", primary: true) { send("progress", ["progress": "started"]) } }
      step("answer.cannot", decline)
    } else if standing == "declined" {
      step("answer.canAfterAll", primary: true) { send("answer", ["answer": "accepted"]) }
    } else {
      step("answer.accept", primary: true) { send("answer", ["answer": "accepted"]) }
      step("answer.cannot", decline)
    }
  }

  private func decline() {
    store.problem = nil
    declining = true
  }

  private func step(_ label: String, primary: Bool = false, _ run: @escaping () -> Void) -> some View {
    NessieButton(planText(label), variant: primary ? .primary : .secondary, size: .compact, action: run)
  }

  private func send(_ step: String, _ body: [String: String]) {
    store.run(step) {
      try await store.api.get(PlanAPI.event(event.id) + "/" + step, "POST", body)
      declining = false
      return nil
    }
  }
}
