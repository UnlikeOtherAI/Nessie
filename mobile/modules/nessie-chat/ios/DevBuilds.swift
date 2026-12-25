import NessieUI
import SwiftUI

/// The reader's builds: what needs attention, what each computer is running and what still waits.
struct DevBuilds: View {
  @Environment(\.openURL) private var openURL
  let api: ChatAPI
  let id: String?
  let navigate: (String) -> Void
  @State private var revision = 0
  @State private var confirming = false
  @State private var busy = false
  @State private var result = ""

  var body: some View {
    let path = devRoot + "/builds" + (id.map { "/" + ClientsLink.segment($0) } ?? "")
    List {
      if id == nil { DevMachineTabs(machine: nil, current: "builds", navigate: navigate) }
      if !result.isEmpty { NessieNotice(devWord("build.result", result)) }
      DevRead(api: api, path: path, loadingKey: "machines.loading", errorKey: "build.unavailable",
              revision: revision, every: { _ in .seconds(5) }, content: { data in
        status(data)
        if let id {
          if let job = data["jobs"].items.first(where: { $0.id == id }) { detail(job, path: path) }
        } else { fleet(data) }
      })
    }
    .navigationTitle(devText("machines.columns.builds"))
    .refreshable { revision += 1 }
  }

  @ViewBuilder private func status(_ data: ChatValue) -> some View {
    if data["status"].text != "live" {
      let need = data["setupNeed"].text
      NessieNotice(need.isEmpty ? devWord("build", data["status"].text) : devWord("build.setupNeed", need),
                   tone: data["status"].text == "unconfigured" ? .neutral : .warning)
      NessieButton(devText("common.helpRail.guide"), variant: .plain, size: .compact) {
        if let url = URL(string: "https://nessie.works/docs/dev#builderella") { openURL(url) }
      }
    }
  }

  @ViewBuilder private func fleet(_ data: ChatValue) -> some View {
    let jobs = data["jobs"].items
    let flagged = jobs.filter(DevBuildWords.flag)
    let waiting = jobs.filter { ["queued", "capturing"].contains($0["phase"].text) }
    let workers = data["workers"].items.sorted {
      DevBuildWords.number($0["reserved"]["cpu"]) ?? -1 > DevBuildWords.number($1["reserved"]["cpu"]) ?? -1
    }
    if !flagged.isEmpty {
      Section { rows(flagged) } header: { Text(devText("stage.attention")) }
    }
    if data["status"].text != "unavailable" && !(workers.isEmpty && waiting.isEmpty) {
      let running = jobs.filter { $0["phase"].text == "executing" && !$0["uncertain"].yes && !$0["released"].yes }
      DevNote(text: devDetails(
        devText("build.sign.running") + " · " + String(running.count),
        devText("build.sign.waiting") + " · " + String(waiting.count),
        reserved(data)))
    } else if data["status"].text == "live" {
      NessieNotice(devText("build.empty"))
    }
    ForEach(workers, id: \.id) { worker in
      workerSection(worker, jobs: jobs.filter { $0["machineId"].text == worker.id && !$0["released"].yes })
    }
    if !waiting.isEmpty {
      Section { rows(waiting) } header: { Text(devText("build.sign.waiting")) }
    }
  }

  /// The processors held across the fleet, said only when every worker gives a current figure.
  private func reserved(_ data: ChatValue) -> String {
    let workers = data["workers"].items
    guard data["status"].text == "live", !workers.isEmpty, workers.allSatisfy({
      $0["ceiling"] != .null && $0["reserved"] != .null
        && ["ready", "limited", "paused", "draining"].contains($0["state"].text)
    }) else { return "" }
    let total = workers.compactMap { DevBuildWords.number($0["ceiling"]["cpu"]) }.reduce(0, +)
    let held = workers.compactMap { DevBuildWords.number($0["reserved"]["cpu"]) }.reduce(0, +)
    return devText("build.reserved") + " · " + DevBuildWords.metric(held) + " / " + DevBuildWords.metric(total)
      + " " + devText("monitor.cpu")
  }

  private func workerSection(_ worker: ChatValue, jobs: [ChatValue]) -> some View {
    Section {
      DevNote(text: DevBuildWords.worker(worker))
      ForEach(DevBuildWords.capacity(worker, jobs: jobs), id: \.self) { DevNote(text: $0) }
      if worker["executorId"].text.isEmpty { DevNote(text: devText("build.unlinked")) }
      let free = worker["free"]
      if free != .null {
        DevNote(text: devDetails(
          devText("build.free"),
          DevBuildWords.metric(DevBuildWords.number(free["cpu"])) + " " + devText("monitor.cpu"),
          devText("build.memoryAmount", ["value": DevBuildWords.memory(free["memory"])])))
      }
      if worker["advisory"].yes { DevNote(text: devText("build.advisory")) }
      rows(jobs)
      if jobs.isEmpty && worker["state"].text == "ready" { DevNote(text: devText("build.empty")) }
      if !worker["executorId"].text.isEmpty {
        NessieButton(worker["label"].text, variant: .plain, size: .compact) {
          navigate(DevRoute.machine(worker["executorId"].text))
        }
      }
    } header: { Text(worker["label"].text) }
  }

  private func rows(_ jobs: [ChatValue]) -> some View {
    ForEach(jobs.sorted(by: DevBuildWords.order), id: \.id) { job in
      NessieListRow(
        DevBuildWords.name(job), subtitle: DevBuildWords.facts(job),
        meta: devWord("build.sign", job["sign"].text),
        accessory: DevBuildWords.flag(job) ? .pill(devText("stage.attention"), tone: .warning) : .chevron,
        subtitleLines: 6
      ) { navigate("/dev/builds/" + ClientsLink.segment(job.id)) }
    }
  }

  private func detail(_ job: ChatValue, path: String) -> some View {
    Section {
      NessieListRow(DevBuildWords.name(job), subtitle: DevBuildWords.facts(job),
                    meta: devWord("build.sign", job["sign"].text), subtitleLines: 8)
      ForEach(Array(job["reasons"].items.enumerated()), id: \.offset) { _, reason in
        NessieNotice(devWord("build.reason", reason["kind"].text), tone: .warning)
      }
      ForEach(Array(job["steps"].items.enumerated()), id: \.offset) { _, step in
        NessieListRow(step["name"].text, meta: devWord("build.stepState", step["status"].text))
      }
      if job["stop"] != .null { stop(job, path: path) }
    }
  }

  @ViewBuilder private func stop(_ job: ChatValue, path: String) -> some View {
    let title = devText(job["subscription"].yes ? "build.detach" : "build.stop")
    if confirming {
      NessieNotice(devText(job["subscription"].yes ? "build.shared" :
                            job["phase"].text == "queued" ? "build.queueLoss" : "build.loss"))
      NessieButton(devText("build.keep")) { confirming = false }
      NessieButton(title, destructive: true) {
        guard !busy, var proof = job["stop"].devJSON as? [String: Any] else { return }
        busy = true
        proof["confirmed"] = true
        Task {
          defer { busy = false; confirming = false; revision += 1 }
          do {
            result = try await api.get(path + "/stop", "POST", proof)["result"].text
          } catch { result = "unconfirmed" }
        }
      }.disabled(busy)
    } else {
      NessieButton(title, destructive: true) { confirming = true }
    }
  }
}

/// How a build and its computer are worded, as the web's build rows word them.
enum DevBuildWords {
  static func number(_ value: ChatValue) -> Double? {
    if case .number(let number) = value { return number }
    return nil
  }

  static func metric(_ value: Double?) -> String {
    value.map { $0.formatted(.number.precision(.fractionLength(0...2)).locale(chatLocale())) } ?? "—"
  }

  static func memory(_ value: ChatValue) -> String { metric(number(value).map { $0 / 1_073_741_824 }) }

  static func flag(_ job: ChatValue) -> Bool {
    ["blocked", "silent", "over", "idle"].contains(job["sign"].text) || job["phase"].text == "quarantined"
  }

  /// What needs attention first, then the oldest.
  static func order(_ left: ChatValue, _ right: ChatValue) -> Bool {
    if flag(left) != flag(right) { return flag(left) }
    let first = number(left["startedAt"]) ?? number(left["createdAt"]) ?? 0
    return first < (number(right["startedAt"]) ?? number(right["createdAt"]) ?? 0)
  }

  static func name(_ job: ChatValue) -> String {
    job["name"].text.isEmpty ? devText("build.command") : job["name"].text
  }

  static func duration(_ milliseconds: Double) -> String {
    let seconds = Int(max(0, milliseconds) / 1_000)
    let minutes = seconds / 60
    let hours = minutes / 60
    if hours >= 24 {
      return devText("dashboard.duration.days", ["days": String(hours / 24), "hours": String(hours % 24)])
    }
    if hours > 0 {
      return devText("dashboard.duration.hours", ["hours": String(hours), "minutes": String(minutes % 60)])
    }
    return devText("dashboard.duration.minutes", ["minutes": String(minutes), "seconds": String(seconds % 60)])
  }

  private static func elapsed(_ job: ChatValue) -> String {
    let start = number(job[job["machineId"].text.isEmpty ? "createdAt" : "startedAt"])
    guard let start, let end = number(job["exitedAt"]) ?? number(job["observedAt"]) else {
      return devText("sessionState.unknown")
    }
    return duration(end - start)
  }

  /// Project, revision, the step or why it waits, quiet time, use, duration and what it holds.
  static func facts(_ job: ChatValue) -> String {
    let revision = job["revision"]
    let current = job["currentStep"]
    let reason = job["reasons"].items.first
    let step = current != .null && current.count >= 1
      ? String(current.count) + "/" + String(job["stepCount"].count)
      : reason.map { devWord("build.reason", $0["kind"].text) } ?? devWord("build.phase", job["phase"].text)
    var activity: [String] = []
    if let quiet = number(job["quietSeconds"]) {
      activity.append(devText("build.sign.quiet") + " · " + duration(quiet * 1_000))
    }
    if let cpu = number(job["cpu"]) { activity.append(metric(cpu) + " " + devText("monitor.cpu")) }
    if job["sign"].text == "silent", let reported = number(job["reportedAt"]),
       let observed = number(job["observedAt"]) {
      activity.append(devText("build.reported") + " · " + duration(observed - reported))
    }
    let allocation = metric(number(job["reserved"]["cpu"])) + " " + devText("monitor.cpu") + " · "
      + devText("build.memoryAmount", ["value": memory(job["reserved"]["memory"])])
    return [
      job["project"].text,
      revision == .null ? "" : devDetails(
        devWord("build.revision", revision["role"].text), String(revision["head"].text.prefix(12))),
      step, activity.joined(separator: " · "), elapsed(job) + " · " + allocation
    ].filter { !$0.isEmpty }.joined(separator: "\n")
  }

  /// What is held of each worker's processors and memory, and what its builds use now. `jobs` are the
  /// worker's unreleased builds; "in use" is said only when every one of them reports a figure.
  static func capacity(_ worker: ChatValue, jobs: [ChatValue]) -> [String] {
    guard worker["ceiling"] != .null && worker["reserved"] != .null else { return [] }
    return ["cpu", "memory"].map { key in
      let isMemory = key == "memory"
      let shown = { (value: Double?) in metric(isMemory ? value.map { $0 / 1_073_741_824 } : value) }
      let used = jobs.compactMap { number($0[key]) }
      let inUse = !jobs.isEmpty && used.count == jobs.count ? used.reduce(0, +) : nil
      let total = shown(number(worker["ceiling"][key]))
      return [
        devText(isMemory ? "monitor.memory" : "monitor.cpu"),
        devText("build.reserved") + " " + shown(number(worker["reserved"][key])) + " / "
          + (isMemory ? devText("build.memoryAmount", ["value": total]) : total),
        devText("build.inUse") + " " + shown(inUse)
      ].joined(separator: " · ")
    }
  }

  static func worker(_ worker: ChatValue) -> String {
    let enrollment = worker["enrollment"].text
    let disconnected = enrollment == "offline" || enrollment == "stale"
    let free = worker["free"]
    let full = free != .null && (number(free["cpu"]) == 0 || number(free["memory"]) == 0)
    var parts: [String] = []
    if worker["reserved"] != .null && worker["ceiling"] != .null {
      parts.append(metric(number(worker["reserved"]["cpu"])) + " / " + metric(number(worker["ceiling"]["cpu"]))
        + " " + devText("monitor.cpu"))
    }
    if let builds = number(worker["visibleBuilds"]), builds > 0 {
      parts.append(devText("machines.columns.builds") + " · " + metric(builds))
    }
    parts.append(full ? devText("build.full") : disconnected ? devWord("build.enrollment", enrollment)
      : devWord("build.worker", worker["state"].text.isEmpty ? "unchecked" : worker["state"].text))
    if !enrollment.isEmpty && !disconnected { parts.append(devWord("build.enrollment", enrollment)) }
    let stale = ["offline", "silent", "unknown", "stopped", "absent", "unjoined"].contains(worker["state"].text)
    if stale, let reported = number(worker["reportedAt"]) {
      parts.append(Date(timeIntervalSince1970: reported / 1_000).formatted(
        Date.FormatStyle(date: .abbreviated, time: .shortened, locale: chatLocale())))
    }
    return devDetails(parts.joined(separator: " · "))
  }
}
