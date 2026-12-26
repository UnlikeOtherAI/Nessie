import NessieUI
import SwiftUI

/// A crew, a place or a van as it is being changed: what was typed or chosen shows at once and saves by itself.
/// A choice saves at once, what is typed when the typing rests, one save after another.
@MainActor
final class PlanDraft: ObservableObject {
  @Published private(set) var state = NessieSaveState.idle
  @Published private var shown: [String: ChatValue] = [:]
  private var waiting: [String: ChatValue] = [:]
  private var rest: Task<Void, Never>?
  private var turn: Task<Void, Never>?
  /// A session that outlives the page, held from the first change until it is saved: a person may leave before the
  /// typing rests.
  private var kept: (id: UUID, api: ChatAPI)?
  private let path: String
  private let store: PlanStore

  init(_ path: String, in store: PlanStore) {
    self.path = path
    self.store = store
  }

  /// The row with what was changed over it, until the row says so itself.
  func over(_ row: ChatValue) -> ChatValue {
    guard case .object(let fields) = row else { return row }
    return .object(fields.merging(shown) { $1 })
  }

  func set(_ change: [String: ChatValue], typed: Bool = false) {
    shown.merge(change) { $1 }
    waiting.merge(change) { $1 }
    hold()
    rest?.cancel()
    rest = Task { [weak self] in
      if typed { try? await Task.sleep(for: .milliseconds(700)) }
      if !Task.isCancelled { self?.save() }
    }
  }

  /// What is waiting is saved now: the page is being left, or the person asked again. It holds itself until it is
  /// saved, so what was typed is kept when the page is left right after.
  func save() {
    let before = turn
    turn = Task {
      await before?.value
      let sending = waiting
      guard !sending.isEmpty else { return }
      hold()
      waiting = [:]
      state = .saving
      do {
        guard let kept else { throw CancellationError() }
        try await kept.api.get(path, "PATCH", sending.mapValues(\.json))
        store.revision += 1
        if waiting.isEmpty { state = .saved }
      } catch {
        waiting = sending.merging(waiting) { $1 }
        state = .failed
      }
      if state != .saving { letGo() }
    }
  }

  private func hold() {
    if kept == nil { kept = ChatSessions.shared.keep(store.api) }
  }

  private func letGo() {
    if let kept { ChatSessions.shared.release(kept.id) }
    kept = nil
  }

  /// Once the row says what was typed, the row is what is shown.
  func settle(_ row: ChatValue) {
    let left = shown.filter { waiting[$0.key] != nil || row[$0.key] != $0.value }
    if left.count != shown.count { shown = left }
  }
}

/// One crew, place or bookable thing (`/calendar/{crews,places,bookables}/:id`): what it is, and everything planned
/// for it.
struct CalendarResourcePage: View {
  let api: ChatAPI
  let kind: String
  let thingID: String
  let navigate: (String) -> Void
  let back: () -> Void
  @StateObject private var store: PlanStore
  @StateObject private var draft: PlanDraft
  @State private var removing = false
  @State private var setUp = PlanAPI.setUp(Date())
  private let path: String

  init(
    api: ChatAPI, kind: String, thingID: String, navigate: @escaping (String) -> Void, back: @escaping () -> Void
  ) {
    self.api = api
    self.kind = kind
    self.thingID = thingID
    self.navigate = navigate
    self.back = back
    let path = PlanAPI.things + "/" + kind + "/" + ClientsLink.segment(thingID)
    self.path = path
    let store = PlanStore(api)
    _store = StateObject(wrappedValue: store)
    _draft = StateObject(wrappedValue: PlanDraft(path, in: store))
  }

  private var row: ChatValue? { store[setUp]?[kind].items.first { $0.id == thingID } }
  private var name: String? { row.map { draft.over($0)["name"].text } }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await store.load(setUp) }) {
      NessieLoadState(store.phase(setUp), skeleton: .detail, retry: { store.revision += 1 }, content: page)
    }
    .navigationTitle(name ?? planText("resource.one." + kind))
    .planFresh(store, api: api, key: path) { await store.load(setUp) }
    .onChange(of: row) { _, next in if let next { draft.settle(next) } }
    .onDisappear { draft.save() }
    .nessieConfirm(
      planText("resource.removeAsk", ["name": name ?? ""]), isPresented: $removing,
      message: planText("resource.removeHelp." + kind), confirmTitle: planText("remove"),
      cancelTitle: planText("cancel")
    ) {
      store.run("remove", again: false) {
        try await api.get(path, "DELETE")
        back()
        return nil
      }
    }
  }

  @ViewBuilder private func page(_ schedule: ChatValue) -> some View {
    let plan = PlanAround(schedule: schedule)
    if let row {
      if plan.canPlan {
        ResourceFields(plan: plan, kind: kind, row: draft.over(row), draft: draft)
        if draft.state != .idle {
          NessieSaveStatus(draft.state, retry: { draft.save() }).nessiePageMargin()
        }
      } else {
        ResourceFacts(plan: plan, kind: kind, row: row, reader: api.userID, navigate: navigate)
      }
      if kind == "places" { NessieSection { DirectionsRow(address: draft.over(row)["address"].text) } }
      PlannedEvents(api: api, key: String(kind.dropLast()), value: thingID, navigate: navigate) { form, around in
        var next = form
        switch kind {
        case "crews": next = around.with(crew: thingID, form)
        case "places": next.place = thingID
        default: next.bookables = [thingID]
        }
        return next
      }
      if plan.canPlan {
        // At the end of a long page, where nobody would see it said at the top.
        if let problem = store.problem { NessieErrorState(problem, layout: .inline) }
        NessieButton(planText("resource.remove." + kind), icon: .trash, destructive: true, fullWidth: true) {
          removing = true
        }
        .disabled(store.busy != nil)
        .nessiePageMargin()
      }
    } else {
      NessieEmptyState(planText("resource.gone"), message: planText("resource.goneHelp"), icon: .calendar)
    }
  }
}

/// A field that keeps its own text, so a save coming back never moves what is being typed.
private struct TypedField: View {
  let label: String
  let limit: Int
  var help: String?
  var lines = false
  let change: (String) -> Void
  @State private var text: String

  init(
    _ label: String, _ value: String, limit: Int, help: String? = nil, lines: Bool = false,
    change: @escaping (String) -> Void
  ) {
    self.label = label
    self.limit = limit
    self.help = help
    self.lines = lines
    self.change = change
    _text = State(initialValue: value)
  }

  var body: some View {
    let typed = Binding(get: { text }, set: { next in
      text = String(next.prefix(limit))
      change(text)
    })
    NessieFormField(label, help: help) {
      if lines { NessieTextArea(label, text: typed) } else { NessieTextField(label, text: typed) }
    }
    .nessiePageMargin()
  }
}

private func chosenOrNone(_ value: String) -> ChatValue { value.isEmpty ? .null : .string(value) }

private struct ResourceFields: View {
  static let colours = ["orange", "blue", "green", "violet", "pink", "sun"]

  let plan: PlanAround
  let kind: String
  let row: ChatValue
  let draft: PlanDraft

  var body: some View {
    TypedField(planText("resource.name"), row["name"].text, limit: 120) { typed in
      let name = typed.trimmingCharacters(in: .whitespacesAndNewlines)
      if !name.isEmpty { draft.set(["name": .string(name)], typed: true) }
    }
    switch kind {
    case "crews": crew
    case "places": typed("address", planText("place.address"), limit: 500)
    default: bookable
    }
    typed(
      "notes", planText("field.notes"), limit: 5000,
      help: planText(["crews": "crew", "places": "place"][kind, default: "bookable"] + ".notesHelp"), lines: true)
  }

  private func typed(
    _ key: String, _ label: String, limit: Int, help: String? = nil, lines: Bool = false
  ) -> some View {
    TypedField(label, row[key].text, limit: limit, help: help, lines: lines) {
      draft.set([key: .string($0)], typed: true)
    }
  }

  /// A crew: who is in it and leads it, where it sets out from and what it takes. A shift given to it starts with
  /// all of that.
  private var crew: some View {
    let members = row["members"].items.map(\.text)
    let named = plan.people.filter { members.contains($0["userId"].text) }
    return NessieSection(footer: planText("crew.membersHelp")) {
      PlanChoices(
        label: planText("crew.members"), values: members, options: planPeople(plan.people, reader: ""),
        none: planText("field.addPerson"), icon: .users
      ) { chosen in
        var change: [String: ChatValue] = ["members": .array(chosen.map { .string($0) })]
        // Somebody who leaves the crew no longer leads it.
        if !chosen.contains(row["leadUserId"].text) { change["leadUserId"] = .null }
        draft.set(change)
      }
      PlanChoice(
        label: planText("field.lead"), value: row["leadUserId"].text, options: planPeople(named, reader: ""),
        none: planText("none"), icon: .flag
      ) { draft.set(["leadUserId": chosenOrNone($0)]) }
      PlanChoice(
        label: planText("crew.place"), value: row["placeId"].text,
        options: planOptions(plan.places, detail: "address", icon: .pin), none: planText("none"), icon: .pin
      ) { draft.set(["placeId": chosenOrNone($0)]) }
      if !plan.bookables.isEmpty {
        PlanChoices(
          label: planText("crew.bookables"), values: row["bookableIds"].items.map(\.text),
          options: planOptions(plan.bookables, detail: "detail", icon: .tools), none: planText("bookable.add"),
          icon: .tools
        ) { draft.set(["bookableIds": .array($0.map { .string($0) })]) }
      }
      PlanChoice(
        label: planText("crew.colour"), value: row["colour"].text,
        options: Self.colours.map { NessieOption($0, planText("colour." + $0)) }, none: planText("none"),
        icon: .appearance
      ) { draft.set(["colour": chosenOrNone($0)]) }
    }
  }

  @ViewBuilder private var bookable: some View {
    let what = row["kind"].text
    NessieSection {
      PlanChoice(
        label: planText("bookable.what"), value: what,
        options: PlanFields.bookableKinds.map { NessieOption($0, planText("bookable.one." + $0)) }, icon: .tools
      ) { draft.set(["kind": .string($0)]) }
    }
    typed("detail", planText("bookable.detail." + what), limit: 200)
    if what != "equipment" {
      TypedField(planText("bookable.seats." + what), PlanForm.number(row["seats"]), limit: 3) { typed in
        let seats = Int(typed).flatMap { (1...500).contains($0) ? ChatValue.number(Double($0)) : nil }
        draft.set(["seats": seats ?? .null], typed: true)
      }
      .keyboardType(.numberPad)
    }
  }
}

/// The same three things for somebody who does not plan: everything they say, nothing to press but where each leads.
private struct ResourceFacts: View {
  let plan: PlanAround
  let kind: String
  let row: ChatValue
  let reader: String
  let navigate: (String) -> Void

  var body: some View {
    switch kind {
    case "crews": crew
    case "places":
      if !row["address"].text.isEmpty {
        NessieSection { NessieValueRow(planText("place.address"), value: row["address"].text) }
      }
    default:
      let what = row["kind"].text
      NessieSection {
        NessieValueRow(planText("bookable.what"), value: planText("bookable.one." + what))
        if !row["detail"].text.isEmpty {
          NessieValueRow(planText("bookable.detail." + what), value: row["detail"].text)
        }
        if what != "equipment", row["seats"] != .null {
          NessieValueRow(planText("bookable.seats." + what), value: PlanForm.number(row["seats"]))
        }
      }
    }
    if !row["notes"].text.isEmpty {
      NessieSection(planText("field.notes")) {
        ChatMarkdown(text: row["notes"].text).padding(.vertical, NessieSpace.s12).nessiePageMargin()
      }
    }
  }

  @ViewBuilder private var crew: some View {
    let members = row["members"].items.map(\.text)
    NessieSection(planText("crew.members")) {
      if members.isEmpty { PlanNote(planText("none")).padding(.vertical, NessieSpace.s12) }
      ForEach(members, id: \.self) { user in
        let name = planName(user, plan.people, reader: reader)
        NessieListRow(
          name, leading: .avatar(NessieAvatar(name: name)),
          accessory: row["leadUserId"].text == user ? .value(planText("leads")) : .chevron
        ) {
          navigate(ClientsLink.path(["calendar"], query: ["tab": "team", "view": "week", "people": user]))
        }
      }
    }
    let place = plan.places.first { $0.id == row["placeId"].text }
    let taken = plan.bookables.filter { thing in row["bookableIds"].items.contains { $0.text == thing.id } }
    if place != nil || !taken.isEmpty {
      NessieSection {
        if let place {
          NessieListRow(
            place["name"].text, meta: planText("crew.place"), leading: .icon(.pin), accessory: .chevron
          ) { navigate(ClientsLink.path(["calendar", "places", place.id])) }
        }
        ForEach(taken, id: \.id) { thing in
          NessieListRow(
            thing["name"].text, subtitle: thing["detail"].text.isEmpty ? nil : thing["detail"].text,
            leading: .icon(.tools), accessory: .chevron
          ) { navigate(ClientsLink.path(["calendar", "bookables", thing.id])) }
        }
      }
    }
  }
}
