import NessieUI
import SwiftUI

/// The machines the team develops on. Capacity answers "where can work go now": team
/// machines first, then the reader's own computers, then ones lent to them, each with
/// its sessions in use, what it takes and why not. Live load is the page's monitor.
struct DevMachinesPage: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  @State private var revision = 0
  @State private var online: [String: Bool] = [:]
  /// Each build machine as the build report has it; empty when the report cannot be read.
  @State private var workers: [ChatValue] = []

  private static let groups = ["team", "own", "shared"]

  private func group(_ machine: ChatValue) -> String {
    machine["settings"]["kind"].text == "team" ? "team" : machine["viewer"]["owns"].yes ? "own" : "shared"
  }

  var body: some View {
    ThemedList {
      Section {
        Picker(devText("machines.views"), selection: Binding(
          get: { "capacity" },
          set: { view in
            if view == "monitor" || view == "builds" { navigate("/dev/machines?view=" + view) }
          }
        )) {
          Text(devText("machines.view.capacity")).tag("capacity")
          Text(devText("machines.view.monitor")).tag("monitor")
          Text(devText("machines.columns.builds")).tag("builds")
        }
        .pickerStyle(.segmented)
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets())
      }
      DevRead(
        api: api, path: "/api/v1/executors/dev/machines", loadingKey: "machines.loading",
        errorKey: "machines.loadError",
        revision: revision
      ) { data in
        let machines = data["machines"].items
        if machines.isEmpty {
          DevDoorway(navigate: navigate)
        } else {
          ForEach(Self.groups, id: \.self) { name in
            let rows = machines.filter { group($0) == name }
            if !rows.isEmpty || name == "team" {
              Section {
                if rows.isEmpty { Text(devText("machines.group.team.none")) }
                ForEach(rows, id: \.self) { machine in
                  DevLinkRow { navigate(DevRoute.machine(machine.id)) } label: {
                    DevMachineRow(machine: machine, online: online[machine.id],
                                  worker: workers.first { $0["executorId"].text == machine.id } ?? .null)
                  }
                  .accessibilityIdentifier("nessie.native.dev.machine")
                }
              } header: {
                Text(devText("machines.group." + name + ".title"))
              } footer: {
                Text(devText("machines.group." + name + ".description"))
              }
            }
          }
          DevOtherBuildMachines(workers: workers.filter { $0["executorId"].text.isEmpty })
          DevEnvironmentsSection(api: api, machines: machines, navigate: navigate)
          DevLoadDemand(api: api, machines: machines.map(\.id)) { online[$0] = $1 }
            .listRowBackground(Color.clear)
            .task(id: revision) { await readBuilds() }
        }
      }
    }
    .refreshable { revision += 1 }
    .task(id: ClientsGrant(api)) {
      DevSnapshots.shared.prefetch(api, "/api/v1/executors/dev/environments")
    }
    .navigationTitle(devText("machines.title"))
  }

  private func readBuilds() async {
    while !Task.isCancelled && api.isActive {
      let report = try? await api.get(devRoot + "/builds")
      guard !Task.isCancelled else { return }
      workers = report?["workers"].items ?? []
      try? await Task.sleep(for: .seconds(10))
    }
  }
}

/// Build machines that run no computer of Dev's.
private struct DevOtherBuildMachines: View {
  let workers: [ChatValue]

  var body: some View {
    if !workers.isEmpty {
      Section {
        ForEach(workers, id: \.id) { worker in
          NessieListRow(worker["label"].text, subtitle: DevBuildWords.worker(worker), subtitleLines: 3)
        }
      } header: {
        Text(devText("build.other"))
      } footer: {
        Text(devText("build.unlinked"))
      }
    }
  }
}

/// One machine: how many coding sessions it runs of how many it allows, whether it
/// takes work now and why not, and how hard it is working.
private struct DevMachineRow: View {
  @EnvironmentObject private var palette: ChatPalette
  let machine: ChatValue
  let online: Bool?
  let worker: ChatValue

  private var presence: String {
    online.map { devText($0 ? "computersHome.presence.online.label" : "computersHome.presence.offline.label") } ?? ""
  }

  /// The system's own mark, green while the computer is online.
  @ViewBuilder private var system: some View {
    let tint = online == true ? palette.color("success", default: Color(uiColor: .systemGreen)) : palette.textMuted
    if let mark = systemMark(machine["os"].text) {
      NessieBrandMark(mark, tint: tint)
    } else {
      Image(systemName: "desktopcomputer").foregroundStyle(tint)
    }
  }

  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      system.frame(width: 24).padding(.top, 2).accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 4) {
        Text(machine["label"].text).font(.headline).fixedSize(horizontal: false, vertical: true)
        if machine["pause"] != .null { DevPill(text: devText("pauseAll.pill"), tone: .warning) }
        Text(DevWords.inUse(machine["sessions"]) + " · "
          + DevWords.availability(machine["now"]["sessions"], open: devText("machines.takingWork")))
          .font(.caption).foregroundStyle(palette.textMuted)
        Text(DevWords.load(machine)).font(.caption).foregroundStyle(palette.textMuted)
        Text(devDetails(devText("build.provider"), DevBuildWords.worker(worker)))
          .font(.caption).foregroundStyle(palette.textMuted)
        Text(devText("title") + " · "
          + DevWords.availability(machine["now"]["builds"], open: devText("machines.buildsOpen")))
          .font(.caption).foregroundStyle(palette.textMuted)
        if !presence.isEmpty { DevPill(text: presence, tone: online == true ? .success : .muted) }
      }
    }
    .padding(.vertical, 2)
    .accessibilityElement(children: .combine)
  }
}

/// Two unregistered connections may carry one name: number them, so no two banners read alike.
private func devEnvironmentName(_ app: ChatValue, among all: [ChatValue]) -> String {
  let label = app["label"].text
  let same = all.filter { $0["label"].text == label }
  guard same.count > 1, let index = same.firstIndex(of: app) else { return label }
  return label + " (#" + String(index + 1) + ")"
}

/// T3 Code on each developer's machine, as Dev knows it: whether it answers, which
/// computer it runs on (so that computer's hours, limit and pause apply to its
/// sessions) and which agents its owner lets work through it. Connecting T3 Code
/// itself belongs to Admin › Apps and connections; this is the doorway to it.
private struct DevEnvironmentsSection: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let machines: [ChatValue]
  let navigate: (String) -> Void
  @State private var revision = 0
  @State private var pending = false
  @State private var failed = false

  var body: some View {
    // An environment can only be said to run on a computer its owner can see.
    let own = machines.filter { $0["viewer"]["owns"].yes }
    Section {
      DevRead(
        api: api, path: "/api/v1/executors/dev/environments", loadingKey: "t3.loading", errorKey: "t3.loadError",
        revision: revision, every: { _ in nil }
      ) { data in
        let rows = data["environments"].items
        let unregistered = data["unregistered"].items
        ForEach(unregistered, id: \.self) { app in
          VStack(alignment: .leading, spacing: 8) {
            Text(devText("t3.unregistered", ["name": devEnvironmentName(app, among: unregistered)]))
              .fixedSize(horizontal: false, vertical: true)
            Button(devText("t3.useForDev")) {
              write("/api/v1/executors/dev/environments", "POST",
                    ["instanceId": app["instanceId"].text, "machineId": NSNull()])
            }
            .buttonStyle(.bordered).disabled(pending)
          }
          .padding(.vertical, 2)
        }
        if failed { DevNote(text: devText("t3.saveError"), tone: .danger) }
        if rows.isEmpty && unregistered.isEmpty { Text(devText("t3.none")) }
        ForEach(rows, id: \.self) { row in environment(row, own: own) }
      }
      Button(devText("t3.connect")) { navigate("/settings/apps/t3-code") }
    } header: {
      Text(devText("t3.title"))
    } footer: {
      Text(devText("t3.description"))
    }
  }

  @ViewBuilder private func environment(_ row: ChatValue, own: [ChatValue]) -> some View {
    let state = row["state"].text
    let agents = row["agents"].items.map { $0["name"].text }
    VStack(alignment: .leading, spacing: 6) {
      Text(row["label"].text).font(.headline)
      Text(agents.isEmpty ? devText("t3.noAgents") : devText("t3.agents", ["names": agents.joined(separator: ", ")]))
        .font(.caption).foregroundStyle(palette.textMuted).fixedSize(horizontal: false, vertical: true)
      HStack(spacing: 8) {
        DevPill(
          text: devWord("t3.state", state),
          tone: state == "connected" ? .success : state == "unreachable" ? .warning : .danger)
        if state != "connected" {
          Text(devWord("t3.remedy", state)).font(.caption).foregroundStyle(palette.textMuted)
        }
      }
      if row["viewerOwns"].yes {
        Picker(devText("t3.columns.runsOn"), selection: Binding(
          get: { row["machineId"].text },
          set: {
            write("/api/v1/executors/dev/environments/" + ClientsLink.segment(row.id), "PATCH",
                  ["machineId": $0.isEmpty ? NSNull() : $0])
          }
        )) {
          Text(devText("t3.notSet")).tag("")
          ForEach(own, id: \.self) { Text($0["label"].text).tag($0.id) }
        }
        .disabled(pending)
      } else {
        let label = machines.first { $0.id == row["machineId"].text }?["label"].text ?? ""
        LabeledContent(devText("t3.columns.runsOn"), value: label.isEmpty ? devText("t3.notSet") : label)
      }
    }
    .padding(.vertical, 2)
  }

  private func write(_ path: String, _ method: String, _ body: [String: Any]) {
    guard !pending else { return }
    pending = true
    failed = false
    Task { @MainActor in
      defer { pending = false }
      do {
        try await api.get(path, method, body)
        if api.isActive { revision += 1 }
      } catch {
        if api.isActive { failed = true }
      }
    }
  }
}
