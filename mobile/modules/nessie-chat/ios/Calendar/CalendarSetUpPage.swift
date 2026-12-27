import NessieUI
import SwiftUI

/// Set up: what the other three parts are made of. The reader's own calendar, hours and days off; the calendars kept
/// in Nessie and who changes them; and the crews, places and vehicles shifts are planned with.
struct CalendarSetUpPage: View {
  private static let parts = ["own", "calendars", "crews", "places", "bookables"]

  let api: ChatAPI
  let route: ClientsRoute
  let navigate: (String) -> Void
  @StateObject private var store: PlanStore
  @State private var adding = false
  @State private var setUp = PlanAPI.setUp(Date())
  private let week: String

  init(api: ChatAPI, route: ClientsRoute, navigate: @escaping (String) -> Void) {
    self.api = api
    self.route = route
    self.navigate = navigate
    _store = StateObject(wrappedValue: PlanStore(api))
    let today = ClientsCalendarClock.local.startOfDay(for: Date())
    week = PlanAPI.week(ClientsCalendarClock.dayRange(today), people: api.userID)
  }

  private var part: String { Self.parts.first { $0 == route.query["part"] } ?? "own" }
  private var things: String? { ["crews", "places", "bookables"].first { $0 == part } }
  private var canPlan: Bool { store[setUp]?["canPlan"].yes == true }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await load() }) {
      CalendarTabs(route: route, current: "setup", navigate: navigate)
      NessieChipStrip {
        ForEach(Self.parts, id: \.self) { name in
          let count = name == "calendars" ? 0 : store[setUp]?[name].items.count ?? 0
          NessieChip(planText("setup." + name), isSelected: name == part, count: count > 0 ? count : nil) {
            navigate(ClientsLink.path(["calendar"], query: ["tab": "setup", "part": name]))
          }
        }
      }
      NessieLoadState(store.phase(setUp), retry: { store.revision += 1 }, content: page)
    }
    .navigationTitle(calendarText("title"))
    .toolbar {
      NessieBarItems {
        if let things, canPlan {
          NessieIconButton(.plus, label: planText("resource.new." + things)) { adding = true }
        }
      }
    }
    .planFresh(store, api: api, key: setUp, load: load)
    .modifier(NewThing(kind: things ?? "crews", store: store, isPresented: $adding, navigate: navigate))
  }

  @ViewBuilder private func page(_ schedule: ChatValue) -> some View {
    let plan = PlanAround(schedule: schedule)
    let accounts = PlanAround.accounts(in: store[PlanAPI.calendars], checking: store.checkingAccounts)
    if things == nil, accounts == nil {
      if store.checkingAccounts {
        NessieSpinner(calendarText("nessie.accountsLoading"))
      } else {
        NessieErrorState(calendarText("nessie.accountsFailed"), layout: .inline) { store.revision += 1 }
      }
    }
    if let things {
      PlanThings(plan: plan, kind: things, reader: api.userID, navigate: navigate) { adding = true }
    } else if part == "calendars" {
      ClientsCalendarManagement(api: api, calendars: plan.calendars, canKeepOwn: accounts?.isEmpty == true, focus: {
        navigate(ClientsLink.path(["calendar"], query: ["tab": "team", "view": "week", "calendar": $0.id]))
      }, changed: { store.revision += 1 })
      CalendarPlanners(plan: plan, store: store)
    } else {
      let own = store[week]?["people"].items.first { $0["self"].yes }?["connections"].items ?? []
      if let accounts {
        ClientsCalendarConnections(
          api: api, accounts: accounts.map { account in own.first { $0.id == account.id } ?? account },
          openAccount: {
            navigate(ClientsLink.path(["calendar"], query: [
              "tab": "team", "view": "week", "account": $0.id, "people": api.userID
            ]))
          }, changed: { store.revision += 1 })
      }
      NessieButton(calendarText("schedule.openAccounts"), fullWidth: true) { navigate("/settings/accounts?tab=mail") }
        .nessiePageMargin()
      ClientsCalendarAvailability(api: api) { store.revision += 1 }
    }
  }

  @MainActor private func load() async { await store.load(setUp, PlanAPI.calendars, week) }
}

private func thingIcon(_ kind: String) -> NessieIconName {
  switch kind {
  case "crews": return .users
  case "places": return .pin
  default: return .tools
  }
}

/// The team's crews, places, or vehicles and rooms, each opening its page.
private struct PlanThings: View {
  let plan: PlanAround
  let kind: String
  let reader: String
  let navigate: (String) -> Void
  let add: () -> Void

  var body: some View {
    let rows = plan.schedule[kind].items
    if rows.isEmpty {
      NessieEmptyState(
        planText("resource.none." + kind), message: planText("resource.noneHelp." + kind), icon: thingIcon(kind)
      ) {
        if plan.canPlan { NessieButton(planText("resource.new." + kind), variant: .primary, action: add) }
      }
    } else {
      NessieSection {
        ForEach(rows, id: \.id) { row in
          let about = about(row)
          NessieListRow(
            row["name"].text, subtitle: about.isEmpty ? nil : about, leading: .icon(thingIcon(kind)),
            accessory: .chevron
          ) { navigate(ClientsLink.path(["calendar", kind, row.id])) }
        }
      }
    }
  }

  private func about(_ row: ChatValue) -> String {
    let parts: [String]
    switch kind {
    case "crews":
      let members = row["members"].items.map { planName($0.text, plan.people, reader: reader) }
      parts = [members.joined(separator: ", "), plan.places.first { $0.id == row["placeId"].text }?["name"].text ?? ""]
    case "places": parts = [row["address"].text]
    default: parts = [planText("bookable.one." + row["kind"].text), row["detail"].text]
    }
    return parts.filter { !$0.isEmpty }.joined(separator: " · ")
  }
}

/// Names a new crew, place or van; the rest of it is filled in on its own page, which opens next.
private struct NewThing: ViewModifier {
  let kind: String
  @ObservedObject var store: PlanStore
  @Binding var isPresented: Bool
  let navigate: (String) -> Void
  @State private var name = ""
  @State private var address = ""
  @State private var what = "vehicle"

  private var said: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  func body(content: Content) -> some View {
    content.nessieSheet(
      planText("resource.new." + kind), isPresented: $isPresented,
      confirm: NessieSheetAction(
        planText("resource.add." + kind), disabled: said.isEmpty || store.busy != nil, isLoading: store.busy == "add",
        action: add)
    ) {
      if let problem = store.problem { NessieErrorState(problem, layout: .inline) }
      if kind == "bookables" {
        NessieSegmentedControl(
          planText("bookable.what"), selection: $what,
          options: PlanFields.bookableKinds.map { NessieOption($0, planText("bookable.one." + $0)) })
          .nessiePageMargin()
      }
      NessieFormField(planText("resource.name"), isRequired: true) {
        NessieTextField(planText("resource.example." + kind), text: $name)
      }
      .nessiePageMargin()
      if kind == "places" {
        NessieFormField(planText("place.address")) { NessieTextField(planText("place.address"), text: $address) }
          .nessiePageMargin()
      }
    }
  }

  private func add() {
    var body = ["name": String(said.prefix(120))]
    if kind == "places" { body["address"] = String(address.trimmingCharacters(in: .whitespaces).prefix(500)) }
    if kind == "bookables" { body["kind"] = what }
    store.run("add") {
      let made = try await store.api.get(PlanAPI.things + "/" + kind, "POST", body)
      isPresented = false
      name = ""
      address = ""
      navigate(ClientsLink.path(["calendar", kind, made.id]))
      return nil
    }
  }
}

/// Who may change each of the team's calendars. Everybody may, until somebody narrows it.
private struct CalendarPlanners: View {
  let plan: PlanAround
  @ObservedObject var store: PlanStore

  var body: some View {
    let team = plan.calendars.filter { $0["kind"].text == "team" && $0["canChange"].yes }
    if !team.isEmpty {
      NessieSection(planText("planners.title"), footer: planText("planners.help")) {
        ForEach(team, id: \.id, content: row)
        if let problem = store.problem { NessieErrorState(problem, layout: .inline) }
      }
      .disabled(store.busy != nil)
    }
  }

  @ViewBuilder private func row(_ calendar: ChatValue) -> some View {
    let only = calendar["planners"]["only"].yes
    let users = calendar["planners"]["userIds"].items.map(\.text)
    let name = planCalendarName(calendar)
    PlanChoice(
      label: name, value: only ? "only" : "all",
      options: ["all", "only"].map { NessieOption($0, planText("planners." + $0)) }, icon: .calendar
    ) { save(calendar, only: $0 == "only", users) }
    if only {
      PlanChoices(
        label: planText("planners.who", ["name": name]), values: users,
        options: planPeople(plan.people, reader: ""), none: planText("none"), icon: .person
      ) { chosen in
        // A calendar always keeps somebody who can change it.
        if !chosen.isEmpty { save(calendar, only: true, chosen) }
      }
    }
  }

  private func save(_ calendar: ChatValue, only: Bool, _ users: [String]) {
    store.run("planners") {
      let planners: [String: Any] = ["only": only, "userIds": users]
      try await store.api.get(
        PlanAPI.calendars + "/" + ClientsLink.segment(calendar.id), "PATCH", ["planners": planners])
      return nil
    }
  }
}
