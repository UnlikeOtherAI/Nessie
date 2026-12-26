import NessieUI
import SwiftUI

private let fleetsPath = devRoot + "/builderella"

func fleetTitle(_ key: String) -> String { devWord("native.fleet", key) }

struct DevFleets: View {
  let api: ChatAPI
  let selected: String?
  let open: (String) -> Void
  @State private var current: [ChatValue]?
  @State private var failed = false
  @State private var revision = 0

  var body: some View {
    ThemedList {
      DevRead(api: api, path: fleetsPath, loadingKey: "machines.loading",
              errorKey: "machines.loadError", revision: revision, request: hosts) { data in
        if let selected {
          if failed {
            NessieNotice(fleetTitle("unavailable"), tone: .danger)
            NessieButton(devText("monitor.retry")) { revision += 1 }
          } else if let host = current?.first(where: { $0["fleetId"].text == selected }) {
            NessieListRow(host["label"].text, subtitle: selected)
            DevFleetConnection(api: api, host: host, revision: revision)
              .id([selected, host["executorId"].text, host["publicKey"].text])
          } else if current != nil {
            NessieNotice(fleetTitle("unavailable"))
          } else { ProgressView(devText("machines.loading")) }
        } else {
          if data.items.isEmpty { DevFleetIntro(open: open) }
          let rows = Dictionary(grouping: data.items, by: { $0["fleetId"].text })
          ForEach(rows.keys.sorted(), id: \.self) { id in
            let names = (rows[id] ?? []).map { $0["label"].text }.joined(separator: ", ")
            NessieListRow(names, subtitle: id, accessory: .chevron) {
              open(ClientsLink.api("/dev/builderella", ["fleet": id]))
            }
          }
        }
      }
    }
    .navigationTitle(devText("builderella.title"))
    .refreshable { revision += 1 }
  }

  private func hosts() async throws -> ChatValue {
    do {
      let data = try await api.get(fleetsPath)
      try Task.checkCancellation()
      guard api.isActive else { throw CancellationError() }
      current = data.items
      failed = false
      return data
    } catch {
      if !Task.isCancelled && api.isActive {
        current = nil
        failed = true
      }
      throw error
    }
  }
}

/// Dev before a build computer is connected: what Builderella does and where to connect one.
private struct DevFleetIntro: View {
  let open: (String) -> Void

  var body: some View {
    Text(devText("builderella.headline")).font(.title3.weight(.semibold))
    Text(devText("builderella.why"))
    Text(devText("builderella.how"))
    Text(devText("builderella.connect")).font(.headline)
    Text(devText("builderella.setup"))
    NessieButton(devText("machines.title")) { open("/dev/machines") }
    if let repository = URL(string: "https://github.com/UnlikeOtherAI/builderella") {
      Link(devText("builderella.repo"), destination: repository)
    }
    if let guide = URL(string: "https://nessie.works/docs/dev#builderella") {
      Link(devText("common.helpRail.guide"), destination: guide)
    }
  }
}

struct DevFleetAccount {
  let api: ChatAPI
  let exchange: DevFleetExchange
  let user: ChatValue
  var manages: Bool { ["developer", "admin"].contains(user["role"].text) }

  func request(_ path: String, method: String = "GET", body: [String: Any]? = nil) async throws -> ChatValue {
    guard api.isActive else { throw CancellationError() }
    let value = try await exchange.send(path: path, method: method, body: body) { envelope in
      try await api.get(fleetsPath + "/exchange", "POST", envelope)
    }
    try Task.checkCancellation()
    guard api.isActive else { throw CancellationError() }
    return value
  }
}

private struct DevFleetConnection: View {
  let api: ChatAPI
  let host: ChatValue
  let revision: Int
  @State private var token = ""
  @State private var account: DevFleetAccount?
  @State private var issue: String?
  @State private var busy = false
  @State private var attempt = 0

  var body: some View {
    if let account {
      NessieListRow(account.user["name"].text, subtitle: account.user["role"].text)
      NessieButton(fleetTitle("disconnect")) { self.account = nil }
      DevFleetPanel(account: account, revision: revision) {
        self.account = nil
        issue = "denied"
      }
    } else {
      Section {
        if let issue { NessieNotice(fleetTitle(issue), tone: .danger) }
        NessieTextField(fleetTitle("token"), text: $token, isSecure: true)
          .secretOnScreen(!token.isEmpty)
          .textInputAutocapitalization(.never).autocorrectionDisabled().disabled(busy)
        NessieButton(fleetTitle("connect")) {
          busy = true
          attempt += 1
        }.disabled(token.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
        if busy { ProgressView() }
      }.task(id: attempt) {
        guard busy else { return }
        await connect()
      }
    }
  }

  private func connect() async {
    let client = DevFleetExchange(host: host, token: token.trimmingCharacters(in: .whitespacesAndNewlines))
    token = ""
    issue = nil
    defer { busy = false }
    do {
      let user = try await client.send(path: "/whoami") { envelope in
        try await api.get(fleetsPath + "/exchange", "POST", envelope)
      }
      guard api.isActive, user["fleet_id"] == host["fleetId"], !user["principal_id"].text.isEmpty else {
        throw DevFleetExchange.Failure.invalid
      }
      account = DevFleetAccount(api: api, exchange: client, user: user)
    } catch DevFleetExchange.Failure.denied {
      issue = "denied"
    } catch {
      if !Task.isCancelled { issue = "unavailable" }
    }
  }
}

enum DevFleetTab: String, CaseIterable {
  case overview, machines, queue, jobs, services, projects, compatibility

  var path: String {
    switch self {
    case .overview, .machines: return "/fleet"
    case .compatibility: return "/fleet/compatibility"
    case .services: return "/environments"
    case .jobs: return "/jobs?limit=80"
    case .queue: return "/queue"
    case .projects: return "/projects"
    }
  }
}

struct DevFleetCommand: Identifiable {
  let name: String
  let id: String
  let path: String
  var method = "POST"
  var body: [String: Any]?
}

private struct DevFleetPanel: View {
  let account: DevFleetAccount
  let revision: Int
  let disconnect: () -> Void
  @Environment(\.scenePhase) private var phase
  @Environment(\.nativeClientsPageVisible) private var visible
  @State private var tab = DevFleetTab.overview
  @State private var job: String?
  @State private var detail = ""
  @State private var result: (path: String, value: ChatValue)?
  @State private var problem = false
  @State private var update = 0
  @State private var confirmation: DevFleetCommand?
  @State private var busy = false

  private var path: String {
    guard let job else { return tab.path }
    let base = "/jobs/" + job
    if detail == "logs" { return base + "/logs?tail=true&limit_bytes=32768" }
    return detail == "artifacts" ? base + "/artifacts" : base
  }

  var body: some View {
    Section {
      if job == nil {
        Picker(fleetTitle("view"), selection: $tab) {
          ForEach(DevFleetTab.allCases, id: \.self) { item in Text(fleetTitle(item.rawValue)).tag(item) }
        }
      } else {
        NessieButton(fleetTitle("back")) {
          if detail.isEmpty { job = nil } else { detail = "" }
        }
      }
      if problem {
        NessieNotice(fleetTitle("unavailable"), tone: .danger)
        NessieButton(devText("monitor.retry")) { update += 1 }
      }
      if let result, result.path == path {
        DevFleetRows(
          data: result.value, tab: $tab, job: $job, detail: $detail, user: account.user,
          canManage: account.manages && !problem, confirm: { confirmation = $0 }
        )
      } else if !problem { ProgressView(devText("machines.loading")) }
      if busy { ProgressView() }
    }
    .disabled(busy)
    .task(id: [path, String(update), String(revision), String(visible && phase == .active)]) {
      guard visible, phase == .active else { return }
      await refresh(path)
    }
    .confirmationDialog(confirmation.map { devDetails(fleetTitle($0.name), $0.id) } ?? "",
                        isPresented: Binding(get: { confirmation != nil }, set: { if !$0 { confirmation = nil } }),
                        titleVisibility: .visible, presenting: confirmation) { action in
      Button(fleetTitle("confirm"), role: .destructive) { Task { await perform(action) } }
      Button(devText("common.cancel"), role: .cancel) {}
    }
  }

  private func refresh(_ address: String) async {
    problem = false
    while !Task.isCancelled && account.api.isActive {
      do {
        let value = try await account.request(address)
        if address == "/fleet", value["fleet_id"] != account.user["fleet_id"] {
          throw DevFleetExchange.Failure.invalid
        }
        if let job, detail.isEmpty, value.id != job { throw DevFleetExchange.Failure.invalid }
        if path == address { result = (address, value) }
        problem = false
      } catch DevFleetExchange.Failure.denied {
        disconnect()
        return
      } catch {
        guard !Task.isCancelled else { return }
        problem = true
        result = nil
      }
      try? await Task.sleep(for: .seconds(10))
    }
  }

  private func perform(_ action: DevFleetCommand) async {
    guard !busy, visible, !problem, account.manages else { return }
    busy = true
    defer { busy = false }
    do {
      _ = try await account.request(action.path, method: action.method, body: action.body)
      update += 1
    } catch DevFleetExchange.Failure.denied {
      disconnect()
    } catch {
      problem = true
    }
  }
}
