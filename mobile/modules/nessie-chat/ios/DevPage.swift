import NessieUI
import SwiftUI

/// The installed Dev destination. Reads are tied to its grant, address and foreground lifetime.
struct DevPage: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let path: String
  let action: ChatAction
  @State private var visible = false
  @State private var catalogRevision = 0

  var body: some View {
    Group {
      if api.isAdminPage, let view = api.adminScreen?.screen.sessionView {
        adminSessions(view).navigationBarTitleDisplayMode(.inline)
      } else if let route = DevRoute(path: path) {
        page(route).navigationBarTitleDisplayMode(.inline)
      } else {
        ClientsUnavailableView()
      }
    }
    .id(path)
    .id(ObjectIdentifier(api.drafts))
    // Reads follow the screen only while it is the one in front.
    .environment(\.nativeClientsPageVisible, visible)
    .onAppear { visible = true }
    .onDisappear { visible = false }
    .tint(palette.link)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("nessie.native.dev")
  }

  private func navigate(_ path: String) {
    guard api.isActive, path.hasPrefix("/"), !path.hasPrefix("//") else { return }
    action("navigate", path)
  }

  @ViewBuilder private func adminSessions(_ view: AdminSnapshot.SessionView) -> some View {
    let parts = ChatPath.parts(path)
    if view == .catalog && parts == ["admin", "computers", "sessions"] {
      NativeAdminPage(api: api, action: action) {
        DevCatalog(api: api, machine: nil, revision: catalogRevision, navigate: navigate)
      }
      .refreshable { catalogRevision += 1 }
    } else if view == .detail, parts.count == 5, parts[0] == "admin", parts[1] == "computers",
      parts[3] == "sessions", let machine = parts[2].removingPercentEncoding,
      let identifier = parts[4].removingPercentEncoding {
      session(machine, identifier, source: ChatPath.query(path, "source"))
    } else {
      ClientsUnavailableView()
    }
  }

  @ViewBuilder private func session(_ machine: String, _ identifier: String, source: String?) -> some View {
    if source == "local-t3" {
      DevT3SessionDetailPage(api: api, executorID: machine, threadID: identifier, navigate: navigate)
    } else {
      DevComputerSession(api: api, machine: machine, session: identifier, source: source, navigate: navigate)
    }
  }

  @ViewBuilder private func page(_ route: DevRoute) -> some View {
    switch route.section {
    case .work: DevWorkPage(api: api, done: route.query["view"] == "done", navigate: navigate)
    case .build: DevBuilds(api: api, id: route.value(2), navigate: navigate)
    case .failingCI: DevCI(api: api, navigate: navigate)
    case .models: DevModels(api: api, navigate: navigate)
    case .fleetDashboard: DevFleets(api: api, selected: route.query["fleet"], open: navigate)
    case .deepTest, .deepAgreement:
      DevDeepTest(api: api, agreement: route.section == .deepAgreement, open: navigate)
    case .deepExample:
      DevDeepTestExample(findingID: route.value(4), navigate: navigate)
    case .session:
      session(route.value(1), route.value(2), source: route.query["source"])
    case .ticket: DevTicketPage(api: api, taskID: route.value(2), navigate: navigate)
    case .sessionLog: DevSessionLogPage(api: api, sessionID: route.value(4), navigate: navigate)
    case .machines:
      switch route.query["view"] {
      case "monitor": DevMonitor(api: api, machine: nil, navigate: navigate)
      case "builds": DevBuilds(api: api, id: nil, navigate: navigate)
      default: DevMachinesPage(api: api, navigate: navigate)
      }
    case .machine:
      if route.query["view"] == "availability" {
        DevMachinePage(api: api, machineID: route.value(2), navigate: navigate)
      } else {
        DevMonitor(api: api, machine: route.value(2), navigate: navigate)
      }
    case .t3Session:
      DevT3SessionDetailPage(
        api: api,
        executorID: route.value(2),
        threadID: route.value(3),
        navigate: navigate
      )
    }
  }
}

/// The tickets being developed, one row each: what stage it is at and why, who and
/// what is working on it, and where. A row opens the ticket's own Dev screen.
struct DevWorkPage: View {
  let api: ChatAPI
  let done: Bool
  let navigate: (String) -> Void
  @State private var view: String
  @State private var revision = 0

  init(api: ChatAPI, done: Bool, navigate: @escaping (String) -> Void) {
    self.api = api
    self.done = done
    self.navigate = navigate
    _view = State(initialValue: done ? "done" : "open")
  }

  var body: some View {
    ThemedList {
      Section {
        Picker(devText("work.views"), selection: $view) {
          Text(devText("work.view.open")).tag("open")
          Text(devText("work.view.done")).tag("done")
        }
        .pickerStyle(.segmented)
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets())
      }
      DevRead(
        api: api,
        path: "/api/v1/executors/dev/work?view=" + view,
        loadingKey: "work.loading",
        errorKey: "work.loadError",
        revision: revision,
        every: { _ in view == "open" ? .seconds(10) : nil }, content: { data in
        let items = data["items"].items
        if items.isEmpty && view == "open" {
          DevFirstWork(api: api, navigate: navigate)
        } else if items.isEmpty {
          Section { Text(devText("work.empty.done")) }
        } else {
          Section {
            ForEach(items, id: \.self) { item in
              DevLinkRow { navigate(DevRoute.ticket(item["taskId"].text)) } label: { DevWorkRow(item: item) }
                .accessibilityIdentifier("nessie.native.dev.ticket")
              DevPullLink(pull: item["pullRequest"])
            }
          }
        }
      })
      if view == "open" {
        DevCatalog(api: api, machine: nil, revision: revision, navigate: navigate)
      }
    }
    .refreshable { revision += 1 }
    .navigationTitle(devText("work.title"))
  }
}

/// Nothing is being developed: either nothing was assigned yet, or there is no
/// computer to develop on, and then the screen is the way to connect one.
private struct DevFirstWork: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  var body: some View {
    DevRead(
      api: api,
      path: "/api/v1/executors/dev/machines",
      loadingKey: "work.loading",
      errorKey: "work.loadError",
      every: { _ in nil }, content: { data in
      if data["machines"].items.isEmpty {
        DevDoorway(navigate: navigate)
      } else {
        Section { Text(devText("work.empty.open")) }
      }
    })
  }
}

private struct DevWorkRow: View {
  @EnvironmentObject private var palette: ChatPalette
  let item: ChatValue

  private var working: String {
    let sessions = item["sessions"].items
    let machines = DevWords.machines(sessions)
    let agent = item["agent"]["name"].text
    return [
      agent.isEmpty ? nil : agent,
      sessions.isEmpty ? devText("work.notStarted") : devCount("work.sessions", sessions.count),
      machines.isEmpty ? nil : machines.joined(separator: ", ")
    ].compactMap { $0 }.joined(separator: " · ")
  }

  private var reason: String? {
    if let reason = DevWords.stageReason(item) { return reason }
    guard item["stage"].text == "needs_you" else { return nil }
    let waiting = item["sessions"].items.first { $0["waiting"] != .null }?["waiting"]["kind"].text ?? ""
    return waiting.isEmpty ? nil : devWord("sessionWaiting", waiting)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text([DevWords.ticketKey(item), item["project"]["name"].text, DevTime.relative(item["updatedAt"].text)]
        .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
        .font(.caption).foregroundStyle(palette.textMuted)
      Text(item["title"].text).font(.headline).fixedSize(horizontal: false, vertical: true)
      HStack(spacing: 8) {
        DevWords.stagePill(item["stage"].text)
        if let reason { Text(reason).font(.caption).foregroundStyle(palette.textMuted) }
      }
      Text(working).font(.caption).foregroundStyle(palette.textMuted)
      // The branch of the writer that holds the ticket now; the rest is on the ticket's page.
      let writer = item["sessions"].items.first { $0["lineage"]["active"].yes }?["lineage"] ?? .null
      if !writer["branch"].text.isEmpty, let branch = TicketWriters.lineage(writer).first {
        Text(branch).font(.caption).foregroundStyle(palette.textMuted)
      }
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .combine)
  }
}

/// A ticket's pull request and how its checks stand, opening where it lives.
private struct DevPullLink: View {
  @Environment(\.openURL) private var openURL
  let pull: ChatValue

  var body: some View {
    if let url = URL(string: pull["url"].text), url.scheme == "https" {
      NessieButton(
        "#" + String(pull["number"].count) + " · " + DevWords.pull(pull), variant: .plain, size: .compact
      ) { openURL(url) }
    }
  }
}

/// One coding session: what it is for, how it stands, where it runs and on which model.
struct DevSessionRow: View {
  @EnvironmentObject private var palette: ChatPalette
  let session: ChatValue
  /// A helper started by another session sits under it, one step in.
  let child: Bool
  let open: (() -> Void)?

  private var place: String {
    [session["machine"]["label"].text, session["model"].text].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private var content: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text([
        devWord("sessionRole", session["role"].text), devWord("sessionSource", session["source"].text),
        session["organize"]["group"]["name"].text, DevTime.relative(session["updatedAt"].text)
      ].filter { !$0.isEmpty }.joined(separator: " · "))
        .font(.caption).foregroundStyle(palette.textMuted)
      Text(session["title"].text).font(.headline).fixedSize(horizontal: false, vertical: true)
      if session["lineage"] != .null {
        ForEach(TicketWriters.lineage(session["lineage"]), id: \.self) { line in
          Text(line).font(.caption).foregroundStyle(palette.textMuted)
        }
      }
      DevWords.sessionPill(session)
      if session["waiting"] != .null, !session["waiting"]["answerableHere"].yes {
        Text(devWord("sessionAnswerIn", session["source"].text)).font(.caption).foregroundStyle(palette.textMuted)
      }
      if !place.isEmpty { Text(place).font(.caption).foregroundStyle(palette.textMuted) }
    }
    .padding(.vertical, 2)
    .padding(.leading, child ? 20 : 0)
    .accessibilityElement(children: .combine)
  }

  var body: some View {
    if let open {
      DevLinkRow(action: open) { content }.accessibilityIdentifier("nessie.native.dev.session")
    } else {
      content
    }
  }
}
