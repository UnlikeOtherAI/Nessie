import NessieUI
import SwiftUI

/// Everything one event says, each part opening the thing it names: the place, the crew, the project, the ticket,
/// the customer, the van, the way there.
struct CalendarEventFacts: View {
  let api: ChatAPI
  let detail: ChatValue
  let navigate: (String) -> Void

  private var event: ChatValue { detail["event"] }
  private var kind: String { event["kind"].text }

  private func person(_ user: String) -> String { planName(user, detail["people"].items, reader: api.userID) }

  var body: some View {
    if let span = ClientsCalendarClock.range(event) {
      when(span)
      EventPeople(detail: detail, day: span.lowerBound, name: person, navigate: navigate)
      links
      let bookables = detail["bookables"].items
      if !bookables.isEmpty {
        NessieSection(planText("field.bookables")) {
          ForEach(bookables, id: \.id) { row in
            NessieListRow(
              row["name"].text, subtitle: row["detail"].text.isEmpty ? nil : row["detail"].text,
              leading: .icon(.tools), accessory: .chevron
            ) { navigate(ClientsLink.path(["calendar", "bookables", row.id])) }
          }
        }
      }
      let journeys = detail["journeys"].items
      if !journeys.isEmpty {
        NessieSection(planText("extra.travel")) {
          ForEach(journeys, id: \.id) { JourneyRow(journey: $0, name: person, navigate: navigate) }
        }
      }
      if !event["notes"].text.isEmpty {
        NessieSection(planText("field.notes")) {
          ChatMarkdown(text: event["notes"].text).padding(.vertical, NessieSpace.s12).nessiePageMargin()
        }
      }
      if detail["series"] != .null { series(detail["series"]) }
      history
    }
  }

  private func when(_ span: Range<Date>) -> some View {
    let work = CalendarPlan.isWork(event)
    let rest = event["breakMinutes"].count
    let length = [PlanClock.duration(CalendarPlan.minutes([span]))]
      + (rest > 0 ? [planText("break", ["time": PlanClock.duration(rest)])] : [])
    let kept = detail["places"].items.first { $0.id == event["place"].id }
    return NessieSection {
      PlanFact(
        label: planText("field.when"), value: PlanClock.whole(event), icon: .clock,
        note: event["allDay"].yes ? "" : length.joined(separator: " · ")
      ) {
        navigate(ClientsLink.path(["calendar"], query: [
          "tab": work ? "shifts" : "mine", "view": "day", "day": ClientsCalendarClock.dayKey(span.lowerBound)
        ]))
      }
      if detail["shift"] != .null {
        PlanFact(label: planText("field.shift"), value: detail["shift"]["title"].text, icon: .briefcase) {
          navigate(CalendarPlan.address(event: detail["shift"].id))
        }
      }
      PlaceFact(
        label: planText("field.from"), place: event["fromPlace"], words: event["fromLocation"].text,
        navigate: navigate)
      PlaceFact(
        label: planText(kind == "journey" ? "field.to" : "field.place"), place: event["place"],
        words: event["location"].text, notes: kept?["notes"].text ?? "", navigate: navigate)
      if event["distanceKm"] != .null {
        PlanFact(
          label: planText("field.distance"),
          value: planText("travel.km", ["km": PlanForm.number(event["distanceKm"])]), icon: .arrowRightLeft)
      }
    }
  }

  @ViewBuilder private var links: some View {
    let crew = event["crew"], project = event["project"], ticket = event["task"]
    let customer = PlanCustomer(event["client"])
    if crew != .null || project != .null || ticket != .null || customer != nil {
      NessieSection {
        if crew != .null {
          PlanFact(label: planText("field.crew"), value: crew["name"].text, icon: .users) {
            navigate(ClientsLink.path(["calendar", "crews", crew.id]))
          }
        }
        if project != .null {
          PlanFact(label: planText("field.project"), value: project["name"].text, icon: .folder) {
            navigate(ClientsLink.path(["projects", project.id]))
          }
        }
        if ticket != .null {
          let address = CalendarPlan.address(ticket: ticket.id, project: ticket["projectId"].text)
          PlanFact(
            label: planText("field.ticket"), value: ticket["title"].text, icon: .ticket,
            note: ticket["done"].yes ? planText("ticket.done") : "",
            open: address.map { address in { navigate(address) } })
        }
        if let customer {
          PlanCustomerName(api: api, customer: customer) { name in
            PlanFact(label: planText("field.customer"), value: name, icon: .contacts) { navigate(customer.address) }
          }
        }
      }
    }
  }

  private func series(_ series: ChatValue) -> some View {
    let last = ClientsCalendarClock.date(series["lastStart"].text).map(PlanClock.day) ?? ""
    return NessieSection(planText("repeat.label")) {
      PlanNote(planText("repeat.position", [
        "position": PlanForm.number(series["position"]), "count": PlanForm.number(series["count"]), "day": last
      ])).padding(.vertical, NessieSpace.s12)
      ForEach(["previous", "next"].filter { !series[$0 + "Id"].text.isEmpty }, id: \.self) { step in
        NessieListRow(
          planText("repeat." + step), leading: .icon(step == "next" ? .arrowRight : .arrowLeft), accessory: .chevron
        ) { navigate(CalendarPlan.address(event: series[step + "Id"].text)) }
      }
    }
  }

  private var history: some View {
    func stamp(_ key: String) -> String {
      ClientsCalendarClock.date(detail[key].text).map(PlanClock.stamp) ?? ""
    }
    var notes: [String] = []
    if !detail["updatedByUserId"].text.isEmpty {
      notes.append(planText("history.changed", [
        "name": person(detail["updatedByUserId"].text), "when": stamp("updatedAt")
      ]))
    }
    if !stamp("publishedAt").isEmpty, kind != "block" {
      notes.append(planText("history.published", ["when": stamp("publishedAt")]))
    }
    let made = planText("history.created", [
      "name": person(detail["createdByUserId"].text), "when": stamp("createdAt")
    ])
    let calendar = detail["calendar"]
    return NessieSection {
      PlanFact(
        label: planText("field.calendar"),
        value: calendar["readable"].yes ? planCalendarName(calendar) : planText("calendar.notYours"), icon: .calendar)
      PlanFact(label: planText("history.label"), value: made, icon: .history, note: notes.joined(separator: "\n"))
    }
  }
}

/// One thing an event says: what it is beside what it says, opening what it names.
private struct PlanFact: View {
  let label: String
  let value: String
  let icon: NessieIconName
  var note = ""
  var open: (() -> Void)?

  var body: some View {
    NessieListRow(
      value, subtitle: note.isEmpty ? nil : note, meta: label, leading: .icon(icon),
      accessory: open == nil ? .none : .chevron, titleLines: 4, subtitleLines: 6, action: open)
  }
}

/// A place the team keeps opens its page; words for anywhere else are read, and a link opens. Both lead to the maps.
private struct PlaceFact: View {
  let label: String
  let place: ChatValue
  let words: String
  var notes = ""
  let navigate: (String) -> Void
  @Environment(\.openURL) private var openURL

  /// A video call's link is a place too.
  private var link: URL? {
    guard let url = URL(string: words.trimmingCharacters(in: .whitespaces)),
      ["https", "http"].contains(url.scheme?.lowercased() ?? "") else { return nil }
    return url
  }

  var body: some View {
    if place != .null {
      let address = place["address"].text
      PlanFact(
        label: label, value: place["name"].text, icon: .pin,
        note: [address, notes].filter { !$0.isEmpty }.joined(separator: "\n")
      ) { navigate(ClientsLink.path(["calendar", "places", place.id])) }
      DirectionsRow(address: address.isEmpty ? place["name"].text : address)
    } else if let link {
      PlanFact(label: label, value: words, icon: .link) { openURL(link) }
    } else if !words.trimmingCharacters(in: .whitespaces).isEmpty {
      PlanFact(label: label, value: words, icon: .pin)
      DirectionsRow(address: words)
    }
  }
}

/// Opens an address in the person's maps: directions start where they are.
struct DirectionsRow: View {
  let address: String
  @Environment(\.openURL) private var openURL

  var body: some View {
    let there = address.trimmingCharacters(in: .whitespacesAndNewlines)
    if !there.isEmpty, let url = URL(string: ClientsLink.api("https://maps.apple.com/", ["daddr": there])) {
      NessieListRow(planText("place.directions"), leading: .icon(.arrowUpRight)) { openURL(url) }
    }
  }
}

/// Who is on it, where each of them stands with it, and how many more it needs.
private struct EventPeople: View {
  let detail: ChatValue
  let day: Date
  let name: (String) -> String
  let navigate: (String) -> Void

  private var event: ChatValue { detail["event"] }

  var body: some View {
    let missing = CalendarPlan.openPlaces(event)
    let named = CalendarPlan.people(on: event)
    if event["everyone"].yes || !named.isEmpty || missing > 0 {
      NessieSection(planText("field.people")) {
        if event["everyone"].yes {
          NessieListRow(planText("everyone"), leading: .icon(.users))
        } else {
          ForEach(named, id: \.self, content: row)
        }
        if missing > 0 {
          NessieListRow(planCount("mark.open", missing), leading: .icon(.personAdd, tone: .warning))
        }
      }
    }
  }

  private func row(_ user: String) -> some View {
    let leads = event["leadUserId"].text == user
    let said = standing(user).joined(separator: " · ")
    return NessieListRow(
      name(user), subtitle: said.isEmpty ? nil : said, leading: .avatar(NessieAvatar(name: name(user))),
      accessory: leads ? .value(planText(event["kind"].text == "journey" ? "drives" : "leads")) : .chevron,
      subtitleLines: 4
    ) {
      navigate(ClientsLink.path(["calendar"], query: [
        "tab": "team", "view": "week", "day": ClientsCalendarClock.dayKey(day), "people": user
      ]))
    }
  }

  private func standing(_ user: String) -> [String] {
    let answer = CalendarPlan.answer(event, user)
    var said: [String] = []
    if let standing = CalendarPlan.standing(event, user) {
      said.append(planText("standing." + standing))
    } else if event["kind"].text == "shift", !event["draft"].yes {
      said.append(planText("standing.none"))
    }
    for (key, word) in [("startedAt", "standing.from"), ("finishedAt", "standing.until")] {
      if let at = ClientsCalendarClock.date(answer[key].text) {
        said.append(planText(word, ["time": PlanClock.time(at)]))
      }
    }
    return said + [answer["note"].text].filter { !$0.isEmpty }
  }
}

private struct JourneyRow: View {
  let journey: ChatValue
  let name: (String) -> String
  let navigate: (String) -> Void

  private var line: String {
    let kept = journey["fromPlace"]["name"].text
    let from = kept.isEmpty ? journey["fromLocation"].text : kept
    let there = CalendarPlan.place(journey)
    var parts = [from.isEmpty || there.isEmpty ? from + there : planText("travel.way", ["from": from, "to": there])]
    if let span = ClientsCalendarClock.range(journey) {
      parts.append(PlanClock.duration(CalendarPlan.minutes([span])))
    }
    if journey["distanceKm"] != .null {
      parts.append(planText("travel.km", ["km": PlanForm.number(journey["distanceKm"])]))
    }
    if !journey["leadUserId"].text.isEmpty {
      parts.append(planText("travel.drives", ["name": name(journey["leadUserId"].text)]))
    }
    return parts.filter { !$0.isEmpty }.joined(separator: " · ")
  }

  var body: some View {
    let way = planText(journey["leg"].text == "back" ? "travel.back" : "travel.there")
    let hours = ClientsCalendarClock.range(journey).map { PlanClock.hours($0.lowerBound, $0.upperBound) }
    NessieListRow(
      [way, hours].compactMap { $0 }.joined(separator: ", "), subtitle: line,
      leading: .icon(.arrowRightLeft, tone: .accent), accessory: .chevron, subtitleLines: 3
    ) { navigate(CalendarPlan.address(event: journey.id)) }
  }
}
