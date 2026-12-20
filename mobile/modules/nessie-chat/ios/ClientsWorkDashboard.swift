import NessieUI
import SwiftUI

struct WorkDashboard: View {
  let api: ChatAPI
  let route: WorkRoute
  let navigate: (String) -> Void
  @State private var revision = 0
  var body: some View {
    List {
      WorkRead(api: api, path: "/api/v1/comms/endpoints", errorKey: "accounts.error") { data in
        let endpoints = data["endpoints"].items.filter { $0["teamId"].text == api.teamID }
        let waiting = endpoints.filter {
          $0["provider"].text == "web" && $0["activatedAt"] == .null && $0["status"].text != "disconnected"
        }
        if endpoints.count == waiting.count {
          WorkSetup(api: api, waiting: waiting, mailboxes: data["availableMailboxes"].items.filter { $0["teamId"].text == api.teamID }, navigate: navigate)
          WorkRead(api: api, path: "/api/v1/comms/crm-authorities", errorKey: "dashboard.lifecycle.error") { authority in
            if authority["teams"].items.contains(where: { $0.id == api.teamID && $0["canConfigure"].yes }) {
              Button(workText("sales.edit")) { navigate("/comms/sales-lifecycle") }
            }
          }
        } else {
          WorkRead(api: api, path: "/api/v1/comms/crm-authorities", errorKey: "dashboard.lifecycle.error") { authority in
            let configure = authority["teams"].items.contains { $0.id == api.teamID && $0["canConfigure"].yes }
            WorkDashboardCards(api: api, route: route, configure: configure, navigate: navigate)
            if configure {
              Button(workText("sales.edit")) { navigate("/comms/sales-lifecycle") }
            }
          }
        }
      }
    }
    .id(revision)
    .refreshable { revision += 1 }
    .navigationTitle(workText("dashboard.title"))
    .toolbar {
      Button { revision += 1 } label: { Image(systemName: "arrow.clockwise") }
        .accessibilityLabel(workText("dashboard.refresh"))
    }
  }
}

private struct WorkDashboardCards: View {
  let api: ChatAPI
  let route: WorkRoute
  let configure: Bool
  let navigate: (String) -> Void
  private var team: String { api.teamID }
  private var tab: String { ["assigned","unassigned"].contains(route.value("tab")) ? route.value("tab") : "open" }
  private var range: String { ["7","30"].contains(route.value("range")) ? route.value("range") : "14" }
  private func update(_ values: [String: String]) { navigate(route.updating(values)) }
  private func scope(_ path: String, _ fields: [String: String] = [:]) -> String {
    WorkRoute(path).updating(fields.merging(["teamId": team]) { value, _ in value })
  }
  var body: some View {
    Section(workText("dashboard.lifecycle.title")) {
      WorkRead(api: api, path: scope("/api/v1/comms/overview/lifecycle"), errorKey: "dashboard.lifecycle.error") { value in
        WorkLifecycle(value: value, configure: configure, navigate: navigate)
      }
    }
    WorkSuggestions(api: api, path: scope("/api/v1/comms/contact-suggestions", ["status":"open","limit":"5","page":String(route.page("suggestionPage"))]),
      route: route, team: team, navigate: navigate)
    Section(workText("dashboard.inbox.title")) {
      WorkRead(api: api, path: scope("/api/v1/comms/overview/queue", ["tab":tab,"page":String(route.page("inboxPage"))]),
        errorKey: "dashboard.inbox.error") { value in
        Picker(workText("dashboard.inbox.tabsLabel"), selection: Binding(get: { tab }, set: { update(["tab":$0, "inboxPage":""]) })) {
          ForEach(["open","assigned","unassigned"], id: \.self) { name in
            Text(workText("dashboard.inbox.tabs." + name) + " (\(value["counts"][name].count))").tag(name)
          }
        }
        if value["rows"].items.isEmpty { Text(workText("dashboard.inbox.empty")) }
        ForEach(value["rows"].items, id: \.id) { row in
          Button { navigate("/comms/conversations/" + workSegment(row.id)) } label: {
            VStack(alignment: .leading, spacing: 4) {
              Text(row["customerLabel"].text.isEmpty ? workText("queue.unknownCustomer") : row["customerLabel"].text).font(.headline)
              let message = row["latestMessage"]
              if message == .null { Text(workText("dashboard.inbox.noMessages")) }
              else {
                Label(message["preview"].text.isEmpty ? row["provider"].text : message["preview"].text,
                  systemImage: message["kind"].text == "inbound" ? "arrow.down.left" : "arrow.up.right").lineLimit(2)
              }
              if let at = workDate(row["oldestNeedsReplyAt"].text) {
                Text(workText("dashboard.inbox.waiting", ["date": at.formatted()])).font(.caption)
              }
            }
          }
        }
        WorkPager(page: value["page"].count, count: value["pageCount"].count) { update(["inboxPage":String($0)]) }
      }
      Button(workText("dashboard.inbox.viewAll")) {
        navigate(WorkRoute("/comms/inbox").updating(["team":team, "view":tab == "open" ? "all" : tab]))
      }
    }
    Section(workText("dashboard.members.title")) {
      WorkRead(api: api, path: scope("/api/v1/comms/overview/team"), errorKey: "dashboard.members.error") { value in
        WorkRead(api: api, path: "/api/v1/identity/presence", errorKey: "dashboard.members.error") { presence in
          WorkMembers(members: value["members"].items, presence: presence["users"].items, route: route, team: team, navigate: navigate)
        }
      }
    }
    Section(workText("dashboard.conversations.title")) {
      Picker(workText("dashboard.conversations.rangeLabel"), selection: Binding(get: { range }, set: { update(["range": $0]) })) {
        ForEach(["7","14","30"], id: \.self) { Text(workText("dashboard.conversations.range", ["count":$0])).tag($0) }
      }
      WorkRead(api: api, path: scope("/api/v1/comms/overview/trend", ["days":range, "tz":TimeZone.current.identifier]), errorKey: "dashboard.conversations.error") { data in
        ForEach(["opened","closed"], id: \.self) { key in
          let current = data["totals"][key].count
          let previous = data["previous"][key].count
          let change = previous > 0 ? (Double(current - previous) / Double(previous)).formatted(.percent.precision(.fractionLength(1)).sign(strategy: .always())) : "—"
          LabeledContent(workText("dashboard.conversations." + key), value: "\(current)  (\(change))")
        }
        let kinds = ["opened", "closed"]
        let days = data["days"].items
        let label = workText("dashboard.conversations.chartLabel")
        NessieTrendChart(label, series: kinds.map { kind in
          NessieTrendSeries(workText("dashboard.conversations." + kind), tone: kind == "opened" ? .info : .success)
        }, points: days.map { day in
          NessieTrendPoint(day["date"].text, values: kinds.map { Double(day[$0].count) })
        })
        DisclosureGroup(label) {
          ForEach(days, id: \.self) { day in
            Text(day["date"].text).nessieText(.captionStrong)
            ForEach(kinds, id: \.self) { kind in
              LabeledContent(workText("dashboard.conversations." + kind), value: day[kind].count.formatted())
            }
          }
        }
      }
    }
  }
}

private struct WorkLifecycle: View {
  let value: ChatValue
  let configure: Bool
  let navigate: (String) -> Void
  var body: some View {
    switch value["state"].text {
    case "ready":
      ForEach(value["stages"].items, id: \.self) { stage in
        Button {
          navigate(WorkRoute("/comms/customers").updating(["view":"people","team":value["teamId"].text,"stage":stage["key"].text]))
        } label: {
          let share = Double(stage["count"].count) / Double(max(value["total"].count, 1))
          LabeledContent(stage.label, value: stage["count"].count.formatted() + " · " + share.formatted(.percent.precision(.fractionLength(0...1))))
        }
      }
    case "needs_team": Text(workText("dashboard.lifecycle.needsTeam"))
    case "unavailable": Text(workText("dashboard.lifecycle.unavailable", ["provider":value["provider"].text == "deepcrm" ? "DeepCRM" : "HubSpot"]))
    default:
      Text(workText("dashboard.lifecycle.notConfigured"))
      if configure { Button(workText("dashboard.lifecycle.setUp")) { navigate("/admin/apps/deep-crm") } }
      else { Text(workText("dashboard.lifecycle.askAdmin")) }
    }
  }
}

private struct WorkMembers: View {
  let members: [ChatValue]
  let presence: [ChatValue]
  let route: WorkRoute
  let team: String
  let navigate: (String) -> Void
  private let states = ["online","away","offline"]
  var body: some View {
    let byID = Dictionary(presence.map { ($0["userId"].text, $0) }, uniquingKeysWith: { first, _ in first })
    let status = states.contains(route.value("memberStatus")) ? route.value("memberStatus") : ""
    let stateOf: (ChatValue) -> String = { byID[$0["userId"].text]?["state"].text ?? "offline" }
    let rows = members.filter { status.isEmpty || stateOf($0) == status }.sorted { a, b in
      let left = states.firstIndex(of: stateOf(a)) ?? 2
      let right = states.firstIndex(of: stateOf(b)) ?? 2
      if left != right { return left < right }
      if a["openAssigned"] != b["openAssigned"] { return a["openAssigned"].count > b["openAssigned"].count }
      return a.label.localizedCaseInsensitiveCompare(b.label) == .orderedAscending
    }
    let pages = max(1, (rows.count + 4) / 5)
    let page = min(route.page("memberPage"), pages)
    Picker(workText("dashboard.members.statusLabel"), selection: Binding(get: { status }, set: {
      navigate(route.updating(["memberStatus":$0, "memberPage":""]))
    })) {
      Text(workText("dashboard.members.allStatuses")).tag("")
      ForEach(states, id: \.self) { Text(workText("dashboard.members.status." + $0)).tag($0) }
    }
    if rows.isEmpty { Text(workText(status.isEmpty ? "dashboard.members.empty" : "dashboard.members.noMatch")) }
    ForEach(Array(rows.dropFirst((page - 1) * 5).prefix(5)), id: \.self) { member in
      let count = member["openAssigned"].count
      let user = member["userId"].text
      VStack(alignment: .leading) {
        Text(member.label.isEmpty ? workText("common.unknownUser") : member.label).font(.headline)
        Text(workText("dashboard.members.status." + stateOf(member))).font(.caption)
        if count > 0 && !user.isEmpty {
          Button(workText("dashboard.members.open", ["count":String(count)])) {
            navigate(WorkRoute("/comms/inbox").updating(["view":"all","team":team,"assignee":user]))
          }
        } else { Text(workText("dashboard.members.none")) }
      }
    }
    WorkPager(page: page, count: pages) { navigate(route.updating(["memberPage":String($0)])) }
  }
}
