import NessieUI
import SwiftUI

/// What an event may also have. Each is offered by name and opens when it is wanted, or when the event has it already.
struct EventExtras: View {
  let api: ChatAPI
  @Binding var form: PlanForm
  let plan: PlanAround
  let fields: PlanFields

  var body: some View {
    if fields.links {
      Extra("links", filled: !form.project.isEmpty || form.ticket != nil || form.customer != nil) {
        EventLinks(api: api, form: $form)
      }
    }
    if fields.bookables, !plan.bookables.isEmpty {
      NessieSection {
        PlanChoices(
          label: planText("field.bookables"), values: form.bookables,
          options: planOptions(plan.bookables, detail: "detail", icon: .tools), none: planText("bookable.add"),
          icon: .tools
        ) { form.bookables = $0 }
      }
    }
    if fields.travel {
      Extra("travel", filled: form.there.isOn || form.back.isOn) {
        TravelWay(leg: "there", form: form, plan: plan, way: $form.there, other: form.back)
        TravelWay(leg: "back", form: form, plan: plan, way: $form.back, other: form.there)
      }
    }
    if fields.repeats {
      Extra("repeat", filled: form.repeats.every != "never") { EventRepeat(repeats: $form.repeats) }
    }
    NessieFormField(planText("field.notes")) { NessieTextArea(planText("field.notes"), text: $form.notes) }
      .nessiePageMargin()
  }
}

private struct Extra<Content: View>: View {
  let name: String
  let content: () -> Content
  @State private var isOpen: Bool

  init(_ name: String, filled: Bool, @ViewBuilder content: @escaping () -> Content) {
    self.name = name
    self.content = content
    _isOpen = State(initialValue: filled)
  }

  var body: some View {
    NessieDisclosure(planText("extra." + name), isExpanded: $isOpen) {
      VStack(alignment: .leading, spacing: NessieSpace.s16) { content() }
    }
  }
}

/// What the time is for: a project, a ticket and a customer, each opening its own page from the event.
private struct EventLinks: View {
  let api: ChatAPI
  @Binding var form: PlanForm
  @State private var projects: [ChatValue] = []
  @State private var findingTicket = false
  @State private var findingCustomer = false

  var body: some View {
    let open = projects.filter { $0["archivedAt"] == .null || $0.id == form.project }
    NessieSection {
      PlanChoice(
        label: planText("field.project"), value: form.project, options: open.map { NessieOption($0.id, $0.label) },
        none: planText("none"), icon: .folder
      ) { form.project = $0 }
      linked("ticket", form.ticket?.title, icon: .ticket) { find($findingTicket) }
      if let customer = form.customer {
        PlanCustomerName(api: api, customer: customer) { name in
          linked("customer", name, icon: .contacts) { find($findingCustomer) }
        }
      } else {
        linked("customer", nil, icon: .contacts) { find($findingCustomer) }
      }
    }
    .planTask(api) { projects = (try? await api.get("/api/v1/tasks/projects").items) ?? [] }
    .nessieSheet(planText("ticket.find"), isPresented: $findingTicket, size: .large) {
      TicketSearchSheet(api: api, filter: "", exclude: []) { ticket in
        findingTicket = false
        let title = ticket["title"].text.isEmpty ? planText("untitled") : ticket["title"].text
        form.ticket = PlanTicket(id: ticket.id, title: title)
        if !ticket["projectId"].text.isEmpty { form.project = ticket["projectId"].text }
        if form.title.trimmingCharacters(in: .whitespaces).isEmpty { form.title = title }
      }
    }
    .nessieSheet(planText("customer.find"), isPresented: $findingCustomer, size: .large) {
      PlanCustomerSearch(api: api) {
        findingCustomer = false
        form.customer = $0
      }
    }
  }

  private func find(_ isFinding: Binding<Bool>) {
    planStopTyping()
    isFinding.wrappedValue = true
  }

  /// What is linked, taken off in one press, or the way to find one.
  @ViewBuilder private func linked(
    _ kind: String, _ chosen: String?, icon: NessieIconName, open: @escaping () -> Void
  ) -> some View {
    NessieListRow(
      chosen ?? planText(kind + ".find"), meta: planText("field." + kind), leading: .icon(icon), accessory: .chevron,
      action: open)
    if let chosen {
      NessieButton(planText("removeOne", ["name": chosen]), variant: .plain, size: .compact) {
        if kind == "ticket" { form.ticket = nil } else { form.customer = nil }
      }
      .nessiePageMargin()
    }
  }
}

/// A customer's name, read from the CRM that holds them; the calendar keeps only which record it is.
struct PlanCustomerName<Row: View>: View {
  let api: ChatAPI
  let customer: PlanCustomer
  @ViewBuilder let row: (String) -> Row
  @State private var name: String?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s0) { row(name ?? planText("customer.one")) }
      .planTask(api, id: customer) {
        let path = ["", "api", "v1", "comms", "crm-records", "objects", ClientsLink.segment(customer.provider),
                    ClientsLink.segment(customer.team), "objects", ClientsLink.segment(customer.object),
                    ClientsLink.segment(customer.record)].joined(separator: "/")
        do {
          let said = try await api.get(path)["record"]["displayName"].text
          name = said.trimmingCharacters(in: .whitespaces).isEmpty ? nil : said
        } catch {
          let status = (error as? ChatFailure)?.status ?? 0
          if [403, 404, 410].contains(status) { name = planText("customer.gone") }
        }
      }
  }
}

/// Finds a customer, a company or a person, by name in the team's CRM.
private struct PlanCustomerSearch: View {
  let api: ChatAPI
  let pick: (PlanCustomer) -> Void
  @State private var text = ""
  @State private var found: [ChatValue]?
  @State private var failed = false

  private var query: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NessieSearchField(text: $text, placeholder: planText("customer.find"))
      .nessiePageMargin()
      .planTask(api, id: query) { await search(query) }
    if query.count < 2 {
      EmptyView()
    } else if failed {
      NessieErrorState(planText("error"), layout: .inline)
    } else if let found {
      if found.isEmpty { NessieEmptyState(planText("customer.none"), icon: .search) }
      NessieSection {
        ForEach(found, id: \.id) { row in
          NessieListRow(row["displayName"].text, leading: .icon(.contacts)) {
            pick(PlanCustomer(
              provider: row["provider"].text, team: row["teamId"].text, object: row["objectId"].text, record: row.id))
          }
        }
      }
    } else {
      NessieSpinner(planText("loading"))
    }
  }

  @MainActor private func search(_ query: String) async {
    found = nil
    failed = false
    guard query.count >= 2 else { return }
    do {
      try await Task.sleep(for: .milliseconds(250))
      var rows: [ChatValue] = []
      for kind in ["businesses", "contacts"] {
        let path = ClientsLink.api("/api/v1/comms/crm-records/" + kind, ["query": query, "limit": "8"])
        rows += try await api.get(path)["records"].items
      }
      try Task.checkCancellation()
      found = rows
    } catch {
      if !Task.isCancelled { failed = api.isActive }
    }
  }
}

/// One way of the travel: a journey of its own beside the shift, which moves with it.
private struct TravelWay: View {
  let leg: String
  let form: PlanForm
  let plan: PlanAround
  @Binding var way: PlanTravel
  let other: PlanTravel

  var body: some View {
    NessieSwitchRow(planText("travel." + leg), isOn: Binding(get: { way.isOn }, set: {
      way = plan.turned($0, way, other: other, of: form)
    }))
    if way.isOn {
      let people = form.everyone ? plan.people : plan.people.filter { form.attendees.contains($0["userId"].text) }
      PlanNumber(label: planText("travel.minutes"), text: $way.minutes)
      PlanPlace(
        label: planText(leg == "there" ? "travel.from" : "travel.to"), plan: plan, place: way.place,
        location: way.location
      ) { way = plan.with(place: $0, location: $1, way, of: form) }
      if !people.isEmpty {
        NessieSection {
          PlanChoice(
            label: planText("field.driver"), value: way.driver, options: planPeople(people, reader: ""),
            none: planText("travel.nobody"), icon: .person
          ) { way.driver = $0 }
        }
      }
      PlanNumber(label: planText("field.distance"), text: $way.km)
    }
  }
}

private struct EventRepeat: View {
  @Binding var repeats: PlanRepeat

  private var days: [NessieOption<String>] {
    var calendar = ClientsCalendarClock.local
    calendar.locale = chatLocale()
    let names = calendar.weekdaySymbols
    return ClientsCalendarClock.weekdays.enumerated().map { NessieOption($1, names[($0 + 1) % 7]) }
  }

  var body: some View {
    NessieSection {
      PlanChoice(
        label: planText("repeat.label"), value: repeats.every,
        options: ["never", "day", "week", "month", "rota"].map { NessieOption($0, planText("repeat.every." + $0)) },
        icon: .refresh
      ) { repeats.every = $0 }
      if repeats.every == "week" {
        PlanChoices(
          label: planText("repeat.days"), values: repeats.days, options: days, none: planText("none"), icon: .calendar
        ) { repeats.days = $0 }
      }
    }
    if repeats.every == "rota" {
      PlanNumber(label: planText("repeat.on"), text: $repeats.on)
      PlanNumber(label: planText("repeat.off"), text: $repeats.off)
    } else if repeats.every != "never" {
      PlanNumber(label: planText("repeat.interval." + repeats.every), text: $repeats.interval)
    }
    if repeats.every != "never" {
      NessieDateField(planText("repeat.until"), selection: $repeats.until).nessiePageMargin()
    }
  }
}
