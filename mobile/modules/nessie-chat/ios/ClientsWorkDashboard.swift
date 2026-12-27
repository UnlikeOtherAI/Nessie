import NessieUI
import SwiftUI

struct WorkDashboard: View {
  let api: ChatAPI
  let route: WorkRoute
  let navigate: (String) -> Void
  @State private var revision = 0
  @State private var loaded: (path: String, bundle: ChatValue)?
  @State private var failedPath: String?
  @State private var fallbackLegacy = false

  private var team: String { api.teamID }
  private var tab: String { ["assigned", "unassigned"].contains(route.value("tab")) ? route.value("tab") : "open" }
  private var range: String { ["7", "30"].contains(route.value("range")) ? route.value("range") : "14" }
  private var dashboardPath: String {
    WorkRoute("/api/v1/comms/overview/dashboard").updating([
      "teamId": team,
      "tab": tab,
      "inboxPage": String(route.page("inboxPage")),
      "suggestionPage": String(route.page("suggestionPage")),
      "days": range,
      "tz": TimeZone.current.identifier,
    ])
  }

  var body: some View {
    let path = dashboardPath
    let currentBundle = (loaded?.path == path ? loaded?.bundle : nil) ?? api.cachedGet(path)
    let currentFailed = failedPath == path && currentBundle == nil
    ThemedList {
      if fallbackLegacy {
        WorkRead(api: api, path: "/api/v1/comms/endpoints", errorKey: "accounts.error") { directory in
          WorkDashboardBody(api: api, route: route, directory: directory, bundle: nil, navigate: navigate) {
            revision += 1
          }
        }.id(revision)
      } else if let bundle = currentBundle {
        WorkDashboardBody(api: api, route: route, directory: bundle["directory"], bundle: bundle, navigate: navigate) {
          revision += 1
        }
      } else if currentFailed {
        Text(workText("accounts.error")).foregroundStyle(.red)
        Button(workText("common.retry")) { revision += 1 }
      } else {
        ProgressView()
      }
    }
    .refreshable { revision += 1 }
    .task(id: "\(path)|\(revision)") { await loadDashboard(for: path) }
    .navigationTitle(workText("dashboard.title"))
    .toolbar {
      Button { revision += 1 } label: { Image(systemName: "arrow.clockwise") }
        .accessibilityLabel(workText("dashboard.refresh"))
    }
  }

  @MainActor
  private func loadDashboard(for path: String) async {
    guard !fallbackLegacy else { return }
    if loaded?.path != path, let cached = api.cachedGet(path) {
      loaded = (path, cached)
    }
    if failedPath == path { failedPath = nil }
    do {
      let fresh = try await api.get(path, forceNetwork: revision > 0)
      guard !Task.isCancelled, path == dashboardPath else { return }
      loaded = (path, fresh)
      failedPath = nil
    } catch let error as ChatFailure where error.status == 404 || error.status == 405 {
      guard !Task.isCancelled, path == dashboardPath else { return }
      fallbackLegacy = true
    } catch {
      guard !Task.isCancelled, path == dashboardPath else { return }
      if loaded?.path != path && api.cachedGet(path) == nil { failedPath = path }
    }
  }
}

private struct WorkSectionRead<Content: View>: View {
  let api: ChatAPI
  let path: String
  let errorKey: String
  let preloaded: ChatValue?
  let onRetry: () -> Void
  @ViewBuilder let content: (ChatValue) -> Content

  var body: some View {
    if let preloaded {
      if preloaded["ok"].yes {
        content(preloaded["data"])
      } else {
        Text(workText(errorKey)).foregroundStyle(.red)
        Button(workText("common.retry"), action: onRetry)
      }
    } else {
      WorkRead(api: api, path: path, errorKey: errorKey, content: content)
    }
  }
}

private struct WorkDashboardBody: View {
  let api: ChatAPI
  let route: WorkRoute
  let directory: ChatValue
  let bundle: ChatValue?
  let navigate: (String) -> Void
  let onRefresh: () -> Void

  var body: some View {
    let endpoints = directory["endpoints"].items.filter { $0["teamId"].text == api.teamID }
    let waiting = endpoints.filter {
      $0["provider"].text == "web" && $0["activatedAt"] == .null && $0["status"].text != "disconnected"
    }
    if endpoints.count == waiting.count {
      WorkSetup(
        api: api,
        waiting: waiting,
        mailboxes: directory["availableMailboxes"].items.filter { $0["teamId"].text == api.teamID },
        navigate: navigate
      )
      WorkSectionRead(
        api: api, path: "/api/v1/comms/crm-authorities", errorKey: "dashboard.lifecycle.error",
        preloaded: bundle?["authorities"], onRetry: onRefresh
      ) { authority in
        if authority["teams"].items.contains(where: { $0.id == api.teamID && $0["canConfigure"].yes }) {
          Button(workText("sales.edit")) { navigate("/comms/sales-lifecycle") }
        }
      }
    } else {
      WorkSectionRead(
        api: api, path: "/api/v1/comms/crm-authorities", errorKey: "dashboard.lifecycle.error",
        preloaded: bundle?["authorities"], onRetry: onRefresh
      ) { authority in
        let configure = authority["teams"].items.contains { $0.id == api.teamID && $0["canConfigure"].yes }
        WorkDashboardCards(
          api: api, route: route, configure: configure, bundle: bundle, navigate: navigate, onRefresh: onRefresh
        )
        if configure {
          Button(workText("sales.edit")) { navigate("/comms/sales-lifecycle") }
        }
      }
    }
  }
}

private struct WorkDashboardCards: View {
  let api: ChatAPI
  let route: WorkRoute
  let configure: Bool
  let bundle: ChatValue?
  let navigate: (String) -> Void
  let onRefresh: () -> Void
  @State private var retried = 0
  private var team: String { api.teamID }
  private var tab: String { ["assigned","unassigned"].contains(route.value("tab")) ? route.value("tab") : "open" }
  private var range: String { ["7","30"].contains(route.value("range")) ? route.value("range") : "14" }
  private func update(_ values: [String: String]) { navigate(route.updating(values)) }
  private func scope(_ path: String, _ fields: [String: String] = [:]) -> String {
    WorkRoute(path).updating(fields.merging(["teamId": team]) { value, _ in value })
  }
  private func retrySection() {
    if bundle != nil { onRefresh() } else { retried += 1 }
  }
  var body: some View {
    Section(workText("dashboard.lifecycle.title")) {
      WorkSectionRead(
        api: api, path: scope("/api/v1/comms/overview/lifecycle"), errorKey: "dashboard.lifecycle.error",
        preloaded: bundle?["lifecycle"], onRetry: onRefresh
      ) { value in
        WorkLifecycle(value: value, configure: configure, navigate: navigate, retry: retrySection)
      }.id(retried)
    }
    if let preloadedSuggestions = bundle?["suggestions"], !preloadedSuggestions["ok"].yes {
      Section {
        Text(workText("suggestions.loadFailed")).foregroundStyle(.red)
        Button(workText("common.retry"), action: onRefresh)
      }
    } else {
      WorkSuggestions(
        api: api,
        path: scope("/api/v1/comms/contact-suggestions", ["status":"open","limit":"5","page":String(route.page("suggestionPage"))]),
        route: route,
        team: team,
        navigate: navigate,
        preloaded: bundle?["suggestions"]["data"],
        onChanged: bundle != nil ? onRefresh : nil
      )
    }
    Section(workText("dashboard.inbox.title")) {
      WorkSectionRead(
        api: api, path: scope("/api/v1/comms/overview/queue", ["tab":tab,"page":String(route.page("inboxPage"))]),
        errorKey: "dashboard.inbox.error", preloaded: bundle?["queue"], onRetry: onRefresh
      ) { value in
        Picker(workText("dashboard.inbox.tabsLabel"), selection: Binding(get: { tab }, set: { update(["tab":$0, "inboxPage":""]) })) {
          ForEach(["open","assigned","unassigned"], id: \.self) { name in
            Text(workText("dashboard.inbox.tabs." + name) + " (\(value["counts"][name].count))").tag(name)
          }
        }
        if value["rows"].items.isEmpty { Text(workText("dashboard.inbox.empty")) }
        WorkSectionRead(
          api: api, path: "/api/v1/identity/presence", errorKey: "dashboard.inbox.error",
          preloaded: bundle?["presence"], onRetry: onRefresh
        ) { presence in
          ForEach(value["rows"].items, id: \.id) { row in
            let holder = row["assignee"]["userId"].text
            Button { navigate("/comms/conversations/" + workSegment(row.id)) } label: {
              WorkQueueRow(api: api, row: row, presence: holder.isEmpty ? nil
                : presence["users"].items.first { $0["userId"].text == holder }?["state"].text ?? "offline")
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
      WorkSectionRead(
        api: api, path: scope("/api/v1/comms/overview/team"), errorKey: "dashboard.members.error",
        preloaded: bundle?["team"], onRetry: onRefresh
      ) { value in
        WorkSectionRead(
          api: api, path: "/api/v1/identity/presence", errorKey: "dashboard.members.error",
          preloaded: bundle?["presence"], onRetry: onRefresh
        ) { presence in
          WorkMembers(
            api: api, members: value["members"].items, presence: presence["users"].items,
            route: route, team: team, navigate: navigate)
        }
      }
    }
    Section(workText("dashboard.conversations.title")) {
      Picker(workText("dashboard.conversations.rangeLabel"), selection: Binding(get: { range }, set: { update(["range": $0]) })) {
        ForEach(["7","14","30"], id: \.self) { Text(workText("dashboard.conversations.range", ["count":$0])).tag($0) }
      }
      WorkSectionRead(
        api: api, path: scope("/api/v1/comms/overview/trend", ["days":range, "tz":TimeZone.current.identifier]),
        errorKey: "dashboard.conversations.error", preloaded: bundle?["trend"], onRetry: onRefresh
      ) { data in
        ForEach(["opened","closed"], id: \.self) { key in
          let current = data["totals"][key].count
          let previous = data["previous"][key].count
          let change = previous > 0 ? (Double(current - previous) / Double(previous)).formatted(.percent.precision(.fractionLength(1)).sign(strategy: .always())) : "—"
          LabeledContent(workText("dashboard.conversations." + key), value: "\(current)  (\(change))")
        }
        let kinds = ["opened", "closed"]
        let days = data["days"].items
        let label = workText("dashboard.conversations.chartLabel")
        NessieSeriesChart(label, categories: days.map { $0["date"].text }, series: kinds.map { kind in
          NessieChartSeries(
            workText("dashboard.conversations." + kind), tone: .status(kind == "opened" ? .info : .success),
            values: days.map { Double($0[kind].count) })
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
  let retry: () -> Void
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
    case "unavailable":
      Text(workText("dashboard.lifecycle.unavailable",
        ["provider": value["provider"].text == "deepcrm" ? "DeepCRM" : "HubSpot"]))
      Button(workText("dashboard.lifecycle.retry"), action: retry)
    default:
      Text(workText("dashboard.lifecycle.notConfigured"))
      if configure { Button(workText("dashboard.lifecycle.setUp")) { navigate("/admin/apps/deep-crm") } }
      else { Text(workText("dashboard.lifecycle.askAdmin")) }
    }
  }
}

private struct WorkMembers: View {
  let api: ChatAPI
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
      WorkMemberRow(api: api, member: member, presence: byID[member["userId"].text] ?? .null) { user in
        navigate(WorkRoute("/comms/inbox").updating(["view":"all","team":team,"assignee":user]))
      }
    }
    WorkPager(page: page, count: pages) { navigate(route.updating(["memberPage":String($0)])) }
  }
}
