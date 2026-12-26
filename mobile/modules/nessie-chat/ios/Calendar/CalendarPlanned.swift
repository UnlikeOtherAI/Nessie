import NessieUI
import SwiftUI

/// What is planned for one thing, on that thing's own page: a project, a ticket, a customer, a crew, a place or a van.
/// What is ahead first, what is over one press away, and a new one that already knows what it is for. Nothing for a
/// person whose team does not open the calendar to them.
struct PlannedEvents: View {
  let api: ChatAPI
  /// The thing as the server asks for it.
  let key: String
  let value: String
  /// Whether somebody who does not plan the team's shifts may set aside time of their own for it here.
  var own = false
  /// Plain inside a list, whose row is the card already.
  var style = NessieSectionStyle.grouped
  let navigate: (String) -> Void
  /// What an event planned from here already knows.
  let start: (PlanForm, PlanAround) -> PlanForm
  @StateObject private var store: PlanStore
  @State private var past = false
  @State private var further: [ChatValue] = []
  @State private var starting: PlanStart?
  @State private var setUp = PlanAPI.setUp(Date())

  init(
    api: ChatAPI, key: String, value: String, own: Bool = false, style: NessieSectionStyle = .grouped,
    navigate: @escaping (String) -> Void, start: @escaping (PlanForm, PlanAround) -> PlanForm
  ) {
    self.api = api
    self.key = key
    self.value = value
    self.own = own
    self.style = style
    self.navigate = navigate
    self.start = start
    _store = StateObject(wrappedValue: PlanStore(api))
  }

  private var path: String { PlanAPI.linked(key, value, past: past) }
  private var pages: [ChatValue] { (store[path].map { [$0] } ?? []) + further }
  private var plan: PlanAround? { store[setUp].map { PlanAround(schedule: $0) } }
  private var kind: String? { plan?.canPlan == true ? "shift" : own && plan != nil ? "block" : nil }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if !store.gone(path), !store.gone(setUp) {
        NessieSection(planText("planned.title"), style: style) {
          NessieSegmentedControl(planText("planned.when"), selection: $past, options: [
            NessieOption(false, planText("planned.ahead")), NessieOption(true, planText("planned.past"))
          ])
          .padding(.vertical, NessieSpace.s8)
          .nessiePageMargin()
          rows
        }
        NessieButtonRow {
          if pages.last?["nextCursor"].text.isEmpty == false {
            NessieButton(planText("planned.more"), size: .compact, isLoading: store.busy == "more", action: more)
          }
          if let kind {
            NessieButton(planText(kind == "shift" ? "new.shift" : "plan.plan"), icon: .plus, size: .compact) {
              begin(kind)
            }
          }
        }
        .nessiePageMargin()
      }
    }
    .onChange(of: path) { further = [] }
    .planFresh(store, api: api, key: path) { await store.load(path, setUp) }
    .planEditor($starting, api: api) { _ in
      further = []
      store.toast = NessieToast(planText("saved.added"))
      store.revision += 1
    }
  }

  @ViewBuilder private var rows: some View {
    let people = pages.flatMap { $0["people"].items }
    let entries = pages.flatMap { $0["events"].items }
      .compactMap { CalendarPlan.entry($0, user: api.userID, now: Date()) }
    if store.failed(path) {
      NessieErrorState(planText("error"), layout: .inline) { store.revision += 1 }
    } else if store[path] == nil {
      NessieSpinner(planText("loading"))
    } else if entries.isEmpty {
      PlanNote(planText(past ? "planned.none.past" : "planned.none.ahead")).padding(.vertical, NessieSpace.s12)
    }
    ForEach(entries) { entry in
      PlanRow(entry: entry, people: people, reader: api.userID) { $0.address.map(navigate) }
    }
  }

  private func more() {
    guard let cursor = pages.last?["nextCursor"].text, !cursor.isEmpty else { return }
    let asked = path
    store.run("more", again: false) {
      let page = try await api.get(ClientsLink.api(asked, ["cursor": cursor]), forceNetwork: true)
      if asked == path { further.append(page) }
      return nil
    }
  }

  private func begin(_ kind: String) {
    guard let plan else { return }
    let span = PlanForm.nextSpan(kind, now: Date())
    let form = PlanForm(
      kind: kind, calendar: kind == "shift" ? plan.shifts : "mine", start: span.lowerBound, end: span.upperBound)
    starting = PlanStart(start(form, plan))
  }
}

/// What is planned for a customer, on their record: a list, whose row holds it.
struct RecordsPlanned: View {
  let api: ChatAPI
  let customer: PlanCustomer
  let navigate: (String) -> Void

  var body: some View {
    Section {
      PlannedEvents(
        api: api, key: "record", value: customer.key, own: true, style: .plain, navigate: navigate
      ) { form, _ in
        var next = form
        next.customer = customer
        return next
      }
      .padding(.vertical, NessieSpace.s8)
      .listRowInsets(EdgeInsets())
    }
  }
}
