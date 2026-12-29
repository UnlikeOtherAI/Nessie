import NessieUI
import SwiftUI

/// One computer's reading and how current it is. Presence and the age of a measurement are separate facts.
struct DevMonitorReading {
  var snapshot = ChatValue.null
  var online = false
  var stale = false
  var loading = true
  var failed = false
  var denied = false
  var subscriptionsVisible = false
}

struct DevMonitor: View {
  let api: ChatAPI
  let machine: String?
  let navigate: (String) -> Void
  @State private var revision = 0

  var body: some View {
    let view = ChatPath.query(api.path, "view") ?? "monitor"
    ThemedList {
      DevMachineTabs(machine: machine, current: view, navigate: navigate)
      if view == "sessions" {
        DevCatalog(api: api, machine: machine, revision: revision, navigate: navigate)
      } else {
        DevRead(api: api, path: devRoot + "/machines", loadingKey: "machines.loading",
                errorKey: "machines.loadError", revision: revision) { data in
          let rows = data["machines"].items.filter { machine == nil || $0.id == machine }
          if rows.isEmpty {
            NessieNotice(devText("monitor.notFound"))
          } else {
            DevMonitorBoard(api: api, computers: rows, detail: machine != nil, revision: revision,
                            navigate: navigate)
          }
        }
      }
    }
    .navigationTitle(devText(view == "sessions" ? "native.machine.sessions" : "machines.view.monitor"))
    .refreshable { revision += 1 }
  }
}

/// Every listed computer's reading, then the accounts they report, each account once.
private struct DevMonitorBoard: View {
  let api: ChatAPI
  let computers: [ChatValue]
  let detail: Bool
  let revision: Int
  let navigate: (String) -> Void
  @Environment(\.scenePhase) private var phase
  @Environment(\.nativeClientsPageVisible) private var visible
  @State private var readings: [String: DevMonitorReading] = [:]
  @State private var workers: [ChatValue] = []
  @State private var jobs: [ChatValue] = []
  @State private var observedAt: Double = 0

  private struct Key: Equatable {
    let ids: [String]
    let revision: Int
  }

  var body: some View {
    ForEach(computers, id: \.id) { computer in
      DevMonitorMachine(computer: computer, reading: readings[computer.id] ?? DevMonitorReading(),
                        worker: workers.first { $0["executorId"].text == computer.id }, jobs: jobs,
                        observedAt: observedAt, detail: detail, navigate: navigate)
    }
    DevMonitorAccounts(computers: computers, readings: readings)
      .task(id: visible && phase == .active ? Key(ids: computers.map(\.id), revision: revision) : nil) {
        guard visible, phase == .active else { return }
        while !Task.isCancelled && api.isActive {
          await refresh()
          try? await Task.sleep(for: .seconds(5))
        }
      }
  }

  /// Readings are telemetry and are read live, never from the snapshot store. A network failure keeps the
  /// last figures; a refusal drops them.
  private func refresh() async {
    // The build report decorates the cards; a reading never waits for it to succeed.
    if let report = try? await api.get(devRoot + "/builds"), api.isActive {
      workers = report["workers"].items
      jobs = report["jobs"].items
      observedAt = DevBuildWords.number(report["observedAt"]) ?? 0
    }
    await withTaskGroup(of: (String, ChatValue?, Int?).self) { group in
      for computer in computers {
        let id = computer.id
        group.addTask { @MainActor in
          do {
            return (id, try await api.get("/api/v1/executors/" + ClientsLink.segment(id) + "/monitor"), nil)
          } catch {
            return (id, nil, (error as? ChatFailure)?.status)
          }
        }
      }
      for await (id, value, status) in group {
        guard !Task.isCancelled, api.isActive else { return }
        if let value {
          readings[id] = DevMonitorReading(
            snapshot: value["snapshot"], online: value["online"].yes, stale: value["stale"].yes,
            loading: false, subscriptionsVisible: value["subscriptionsVisible"].yes)
        } else {
          var reading = readings[id] ?? DevMonitorReading()
          reading.loading = false
          reading.failed = true
          if let status, [401, 403, 404].contains(status) { reading = DevMonitorReading(loading: false, failed: true,
                                                                                        denied: true) }
          readings[id] = reading
        }
      }
    }
  }
}

private struct DevMonitorMachine: View {
  let computer: ChatValue
  let reading: DevMonitorReading
  let worker: ChatValue?
  let jobs: [ChatValue]
  let observedAt: Double
  let detail: Bool
  let navigate: (String) -> Void

  private var snapshot: ChatValue { reading.snapshot }

  private var status: (text: String, tone: NessieTone) {
    if reading.denied { return (devText("dashboard.state.error"), .danger) }
    if reading.failed { return (devText("dashboard.state.error"), .warning) }
    if reading.loading { return (devText("dashboard.state.connecting"), .neutral) }
    return reading.online ? (devText("monitor.online"), .success) : (devText("monitor.offline"), .neutral)
  }

  /// "From last reading …" whenever the figures are not live.
  private var age: String {
    guard snapshot != .null, reading.stale || !reading.online || reading.failed else { return "" }
    return devText("dashboard.lastReading", ["time": DevTime.relative(snapshot["capturedAt"].text)])
  }

  private func number(_ key: String) -> Double? { DevBuildWords.number(snapshot[key]) }
  private func percent(_ value: Double?) -> String { value.map { "\(Int($0.rounded()))%" } ?? "—" }
  private func gib(_ value: Double?) -> String { DevBuildWords.metric(value.map { $0 / 1_073_741_824 }) }

  private func share(_ used: Double?, _ total: Double?) -> Double? {
    guard let used, let total, total > 0 else { return nil }
    return min(100, 100 * used / total)
  }

  var body: some View {
    Section {
      NessieListRow(
        computer["label"].text, subtitle: devDetails(age, snapshot["processor"].text),
        accessory: .pill(status.text, tone: status.tone), subtitleLines: 4,
        action: { navigate(DevRoute.machine(computer.id)) })
      if reading.denied {
        NessieNotice(devText("dashboard.accessDenied", ["computers": computer["label"].text]), tone: .danger)
      } else if reading.failed {
        NessieNotice(devText("dashboard.readingsFailed", ["computers": computer["label"].text]), tone: .warning)
      }
      if snapshot != .null {
        figures
        processes
      } else if !reading.loading && !reading.failed {
        NessieNotice(devText(reading.online ? "monitor.unavailable" : "dashboard.offlineComputer",
                             ["computer": computer["label"].text]))
      }
      NessieListRow(devText("machines.columns.builds"), subtitle: builds,
                    accessory: .chevron, subtitleLines: 6) { navigate("/dev/machines?view=builds") }
      if detail, let worker {
        let own = jobs.filter { $0["machineId"].text == worker.id && !$0["released"].yes }
        if let baseline = DevBuildWords.baselineReserve(worker) { DevNote(text: baseline) }
        ForEach(DevBuildWords.capacity(worker, jobs: own), id: \.self) { DevNote(text: $0) }
        ForEach(DevBuildWords.externalReservations(worker, observedAt: observedAt), id: \.self) { DevNote(text: $0) }
        let free = worker["free"]
        if free != .null {
          DevNote(text: devDetails(
            devText("build.free"),
            DevBuildWords.metric(DevBuildWords.number(free["cpu"])) + " " + devText("monitor.cpu"),
            devText("build.memoryAmount", ["value": DevBuildWords.memory(free["memory"])])))
        }
      }
    }
  }

  /// Build summary for the machine card; detailed capacity and reservations appear in dedicated rows below.
  private var builds: String? {
    worker.map(DevBuildWords.worker)
  }

  @ViewBuilder private var figures: some View {
    let uptime = Int(number("uptimeSeconds") ?? 0)
    DevNote(text: devDetails(
      snapshot["hostname"].text, snapshot["address"].text,
      devText("dashboard.up", ["days": String(uptime / 86_400), "hours": String(uptime / 3_600 % 24)])))
    let cores = snapshot["cores"].count
    if cores > 0 {
      DevNote(text: devDetails(
        devText("dashboard.cores", ["value": String(cores)]),
        number("load").map { devText("dashboard.load", ["value": DevBuildWords.metric($0)]) } ?? ""))
    }
    NessieListRow(devText("monitor.cpu"), meta: percent(number("cpu")))
    NessieListRow(devText("monitor.gpu"), meta: percent(number("gpu")))
    DevMonitorHistory(history: snapshot["history"].items, stale: reading.stale)
    NessieListRow(
      devText("monitor.memory"),
      subtitle: devText("dashboard.capacity", [
        "used": gib(number("memoryUsedBytes")), "total": gib(number("memoryTotalBytes"))
      ]),
      meta: percent(share(number("memoryUsedBytes"), number("memoryTotalBytes"))))
    if let total = number("gpuMemoryTotalBytes"), total > 0 {
      NessieListRow(
        devText("dashboard.vram"),
        subtitle: devText("dashboard.capacity", ["used": gib(number("gpuMemoryUsedBytes")), "total": gib(total)]),
        meta: percent(share(number("gpuMemoryUsedBytes"), total)))
    }
    let used = number("diskUsedBytes")
    let size = number("diskTotalBytes")
    NessieListRow(
      devText("monitor.disk"),
      subtitle: used.flatMap { used in size.map { devText("dashboard.free", ["value": gib($0 - used)]) } },
      meta: percent(share(used, size)))
  }

  /// The busiest process on a fleet card; the computer's own screen lists them all.
  @ViewBuilder private var processes: some View {
    let all = snapshot["processes"].items
    if all.isEmpty { DevNote(text: devText("dashboard.noProcesses")) }
    ForEach(Array(all.prefix(detail ? all.count : 1)), id: \.self) { process in
      let memory = DevBuildWords.number(process["memoryBytes"])
      NessieListRow(
        name(process["name"].text),
        subtitle: memory.map { bytes in
          bytes >= 1_073_741_824 ? gib(bytes) + " GiB" : DevBuildWords.metric(bytes / 1_048_576) + " MiB"
        },
        meta: percent(DevBuildWords.number(process["cpu"])) + " " + devText("monitor.cpu"))
    }
  }

  /// Windows numbers duplicate instances; the process id already tells them apart.
  private func name(_ raw: String) -> String {
    guard snapshot["os"].text == "windows" else { return raw }
    return raw.replacingOccurrences(of: "#\\d+$", with: "", options: .regularExpression)
  }
}

/// Processor and graphics use over the last minute, on a fixed 0–100% scale.
private struct DevMonitorHistory: View {
  let history: [ChatValue]
  let stale: Bool

  var body: some View {
    let trace = devMonitorTrace(history.compactMap { point in
      DevTime.date(point["at"].text).map { date in
        DevMonitorSample(
          taken: date, cpu: DevBuildWords.number(point["cpu"]), gpu: DevBuildWords.number(point["gpu"]))
      }
    })
    let time = Date.FormatStyle(date: .omitted, time: .standard).locale(chatLocale())
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      NessieSeriesChart(
        devText("dashboard.history"),
        categories: trace.times.map { $0.formatted(time) },
        series: [
          NessieChartSeries(devText("monitor.gpu"), tone: .status(.info), values: trace.gpu),
          NessieChartSeries(devText("monitor.cpu"), tone: .status(.success), values: trace.cpu)
        ],
        shape: .line, domain: 0...100, positions: trace.positions,
        format: { "\(Int($0.rounded()))%" })
      DevNote(text: devText(history.isEmpty ? "monitor.noReading" : stale ? "monitor.historyStale" : "monitor.history"))
    }
  }
}
