import NessieUI
import SwiftUI

/// One build, as the web's build page shows it: how it stands and why, the ticket and the revision it
/// checks, what it has done and used, its steps, and a question about it for the person's assistant.
struct DevBuildDetail: View {
  let api: ChatAPI
  let job: ChatValue
  /// The label of the computer that runs it; empty while it waits for one.
  let worker: String
  let path: String
  let navigate: (String) -> Void
  /// What the server answered to a stop, shown at the top of the screen.
  @Binding var result: String
  let refresh: () -> Void

  var body: some View {
    Section {
      NessieListRow(
        DevBuildWords.name(job), subtitle: devDetails(worker, DevBuildWords.facts(job)),
        meta: devWord("build.sign", job["sign"].text), subtitleLines: 8)
      if let evidence { NessieNotice(evidence.text, tone: evidence.tone) }
      DevNote(text: devDetails(job.id, DevBuildWords.moment(job["observedAt"])))
      DevBuildAsk(api: api, job: job, navigate: navigate)
      if job["stop"] != .null {
        DevBuildStop(api: api, job: job, path: path, result: $result, refresh: refresh)
      }
    }
    DevBuildRevisions(job: job, navigate: navigate)
    let reasons = job["reasons"].items
    if !reasons.isEmpty {
      Section(devText("build.sign.waiting")) {
        ForEach(Array(reasons.enumerated()), id: \.offset) { _, reason in
          NessieNotice(
            devDetails(
              devWord("build.reason", reason["kind"].text),
              reason["permanent"].yes ? devText("build.permanent") : ""),
            tone: .warning)
        }
      }
    }
    DevBuildActivity(job: job)
    DevBuildSteps(job: job)
  }

  /// What a sign that needs explaining means for the person.
  private var evidence: (text: String, tone: NessieTone)? {
    let sign = job["sign"].text
    guard ["idle", "silent", "blocked", "stopping"].contains(sign) else { return nil }
    return (devText("build.evidence." + sign), sign == "stopping" ? .info : .warning)
  }
}

/// The ticket the build belongs to, and the exact revision, snapshot, check and artifacts it vouches for.
private struct DevBuildRevisions: View {
  let job: ChatValue
  let navigate: (String) -> Void

  var body: some View {
    let several = job["revisions"].items
    let revisions = several.isEmpty ? [job["revision"]].filter { $0 != .null } : several
    ForEach(Array(revisions.enumerated()), id: \.offset) { _, revision in
      Section(devText("build.revision.title")) {
        let checked = revision["role"].text == "verifier" ? revision["status"].text : ""
        NessieListRow(
          devText("ticket.title"),
          subtitle: devDetails(
            devWord("build.revision", revision["role"].text),
            checked.isEmpty ? "" : devWord("build.revision", checked)),
          leading: .icon(.ticket), accessory: .chevron
        ) { navigate("/dev/work/" + ClientsLink.segment(revision["taskId"].text)) }
        NessieValueRow(devText("build.revision.commit"), value: revision["head"].text, isMonospaced: true)
        NessieValueRow(devText("build.revision.snapshot"), value: revision["snapshotId"].text, isMonospaced: true)
        if !revision["checkId"].text.isEmpty {
          NessieValueRow(devText("build.revision.check"), value: revision["checkId"].text, isMonospaced: true)
        }
        let artifacts = revision["artifacts"].items.map { $0["digest"].text }
        if !artifacts.isEmpty {
          NessieValueRow(
            devText("build.revision.artifacts"), value: artifacts.joined(separator: "\n"), isMonospaced: true)
        }
      }
    }
  }
}

/// When things happened to the build, what it holds and uses, and its processor use over the last minute.
private struct DevBuildActivity: View {
  let job: ChatValue

  var body: some View {
    Section(devText("build.activity")) {
      ForEach(Array(lines.enumerated()), id: \.offset) { _, line in NessieValueRow(line.label, value: line.value) }
      let held = DevBuildWords.number(job["reserved"]["cpu"]) ?? 0
      if job["history"].items.count > 1, held > 0 { chart(held: held) }
    }
  }

  private struct Line {
    let label: String
    let value: String
  }

  private var lines: [Line] {
    var lines = [
      Line(label: devText("build.phase.queued"), value: DevBuildWords.moment(job["createdAt"])),
      Line(label: devText("build.reserved"), value: DevBuildWords.allocation(job))
    ]
    if job["attempt"] != .null {
      lines.append(Line(label: devText("build.attempt"), value: String(job["attempt"]["generation"].count)))
    }
    if !job["outcome"].text.isEmpty {
      lines.append(Line(label: devText("build.outcome"), value: devWord("build.resultName", job["outcome"].text)))
    }
    if !job["machineId"].text.isEmpty {
      let reserved = job["reserved"]
      lines += [
        Line(label: devText("build.started"), value: DevBuildWords.moment(job["startedAt"])),
        Line(label: devText("build.stepChanged"), value: DevBuildWords.moment(job["lastStepChangeAt"])),
        Line(label: devText("monitor.cpu"), value: DevBuildWords.metric(DevBuildWords.number(job["cpu"])) + " / "
          + DevBuildWords.metric(DevBuildWords.number(reserved["cpu"]))),
        Line(label: devText("monitor.memory"), value: devText("build.memoryAmount", [
          "value": DevBuildWords.memory(job["memory"]) + " / " + DevBuildWords.memory(reserved["memory"])
        ])),
        Line(label: devText("build.processes"), value: DevBuildWords.metric(DevBuildWords.number(job["processes"]))),
        Line(label: devText("build.reported"), value: DevBuildWords.moment(job["reportedAt"]))
      ]
    }
    if job["released"].yes {
      lines.append(Line(label: devText("build.released"), value: DevBuildWords.moment(job["releasedAt"])))
    }
    return lines
  }

  /// Processor use as a share of what the build holds.
  private func chart(held: Double) -> some View {
    let observed = DevBuildWords.number(job["observedAt"]) ?? 0
    let trace = devMonitorTrace(job["history"].items.compactMap { point in
      guard let taken = DevBuildWords.number(point["at"]), observed - taken <= 60_000 else { return nil }
      return DevMonitorSample(
        taken: Date(timeIntervalSince1970: taken / 1_000),
        cpu: DevBuildWords.number(point["cpu"]).map { min(100, $0 * 100 / held) }, gpu: nil)
    })
    let time = Date.FormatStyle(date: .omitted, time: .standard).locale(chatLocale())
    return VStack(alignment: .leading, spacing: NessieSpace.s4) {
      DevNote(text: devText("monitor.cpuHistory"))
      NessieSeriesChart(
        devText("monitor.cpuHistory"),
        categories: trace.times.map { $0.formatted(time) },
        series: [NessieChartSeries(devText("monitor.cpu"), tone: .status(.success), values: trace.cpu)],
        shape: .line, domain: 0...100, positions: trace.positions,
        format: { "\(Int($0.rounded()))%" })
    }
  }
}

/// The build's steps in order, each with how it went and how long it took.
private struct DevBuildSteps: View {
  let job: ChatValue

  var body: some View {
    let steps = job["steps"].items
    if !steps.isEmpty {
      let offset = job["stepOffset"].count
      Section(devText("build.step")) {
        if steps.count < job["stepCount"].count {
          DevNote(text: devText("build.stepRange", [
            "first": String(offset + 1), "last": String(offset + steps.count), "total": String(job["stepCount"].count)
          ]))
        }
        ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
          let number = String(offset + index + 1)
          let name = step["name"].text
          NessieListRow(
            name.isEmpty ? devText("build.unnamedStep", ["number": number]) : devDetails(number, name),
            subtitle: devDetails(devWord("build.stepState", step["status"].text), took(step)))
        }
      }
    }
  }

  private func took(_ step: ChatValue) -> String {
    guard let start = DevBuildWords.number(step["start"]),
      let end = DevBuildWords.number(step["end"]) ?? DevBuildWords.number(job["exitedAt"])
        ?? DevBuildWords.number(job["observedAt"])
    else { return "" }
    return DevBuildWords.duration(end - start)
  }
}

/// Starts a conversation with the person's own assistant about this build.
private struct DevBuildAsk: View {
  let api: ChatAPI
  let job: ChatValue
  let navigate: (String) -> Void
  @State private var busy = false
  @State private var failed = false
  /// The request whose answer never came. Asking again repeats it with its id, so it is not asked twice.
  @State private var unanswered: Question?

  private struct Question {
    let message: String
    let id = UUID().uuidString.lowercased()
  }

  var body: some View {
    if failed { NessieNotice(devText("build.askFailed"), tone: .danger) }
    NessieButton(devText("build.ask"), icon: .sparkles, isLoading: busy) { Task { await ask() } }
      .disabled(busy)
      .accessibilityIdentifier("nessie.native.dev.build.ask")
  }

  @MainActor private func ask() async {
    guard !busy else { return }
    busy = true
    failed = false
    defer { busy = false }
    var sending = false
    do {
      let assistant = try await api.get("/api/v1/messaging/personal-assistant/bootstrap", "POST", [:])
      let agent = assistant["agent"].id
      let channel = assistant["channel"].id
      guard !agent.isEmpty, !channel.isEmpty else {
        failed = true
        return
      }
      let question = unanswered ?? Question(message: DevBuildWords.question(job))
      unanswered = question
      sending = true
      let conversation = try await api.get(
        "/api/v1/agents/" + ClientsLink.segment(agent) + "/conversations", "POST",
        ["channelId": channel, "message": question.message, "clientMessageId": question.id])["conversation"]
      unanswered = nil
      guard api.isActive else { return }
      let room = conversation["channel"].id.isEmpty ? channel : conversation["channel"].id
      if !conversation.id.isEmpty { ChatComposerArrival.expect(conversation.id) }
      navigate("/channels/" + room + (conversation.id.isEmpty ? "" : "/threads/" + conversation.id))
    } catch {
      if sending, let failure = error as? ChatFailure, failure.refusedDefinitively, failure.status != 401 {
        unanswered = nil
      }
      failed = true
    }
  }
}

/// Stopping a build, taking it off the queue or leaving a shared one, after the person confirms.
private struct DevBuildStop: View {
  let api: ChatAPI
  let job: ChatValue
  let path: String
  @Binding var result: String
  let refresh: () -> Void
  @State private var confirming = false
  @State private var busy = false

  var body: some View {
    let shared = job["subscription"].yes
    let queued = job["phase"].text == "queued"
    let title = devText(shared ? "build.detach" : queued ? "build.remove" : "build.stop")
    if confirming {
      NessieNotice(devText(shared ? "build.shared" : queued ? "build.queueLoss" : "build.loss"))
      NessieButton(devText("build.keep")) { confirming = false }
      NessieButton(title, destructive: true) { stop() }.disabled(busy)
    } else {
      NessieButton(title, destructive: true) { confirming = true }
    }
  }

  private func stop() {
    guard !busy, var proof = job["stop"].devJSON as? [String: Any] else { return }
    busy = true
    proof["confirmed"] = true
    Task {
      defer {
        busy = false
        confirming = false
        refresh()
      }
      do {
        result = try await api.get(path + "/stop", "POST", proof)["result"].text
      } catch { result = "unconfirmed" }
    }
  }
}
