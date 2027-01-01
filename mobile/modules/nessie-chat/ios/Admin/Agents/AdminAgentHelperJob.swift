import NessieUI
import SwiftUI

/// One job an agent led: who did what, the outcome it works towards, and the way to stop it.
struct AdminAgentHelperJob: View {
  private struct Run {
    let agentID: String
    let runID: String
    let name: String
  }

  let session: AdminSession
  let graph: ChatValue
  /// The outcome the job works towards, or empty.
  let outcome: String
  let reload: () -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var run: Run?

  private var root: String { graph["rootRunId"].text }
  private var canStop: Bool {
    let job = graph["jobs"].items.first { $0["rootRunId"].text == root }
    return ["running", "pending", "waiting_approval", "waiting_input"].contains(job?["status"].text ?? "")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      let assignments = graph["assignments"].items
      if !assignments.isEmpty {
        NessieSection {
          ForEach(Array(assignments.enumerated()), id: \.offset) { index, row in assignment(row, index) }
        }
      }
      if !outcome.isEmpty {
        NativeOutcomeCard(
          api: session.api, message: .object(["metadata": .object(["outcomeJobId": .string(outcome)])]),
          navigate: { session.open($0) }
        )
        .nessiePageMargin()
      }
      if canStop {
        let asked = actions.busy != nil || actions.version > 0
        AdminAgentButton(
          asked ? adminText("specialistTeams.stopRequested") : adminText("specialistTeams.stopJob"), icon: .stop,
          destructive: true, busy: actions.busy != nil, enabled: !asked, action: stop)
        AdminAgentLine(adminText("specialistTeams.stopHint"), role: .caption)
      }
      AdminAgentProblem(actions: actions)
    }
    .nessieSheet(
      adminText("specialistTeams.runFor", ["name": run?.name ?? ""]), isPresented: $run.adminAgentShown(),
      size: .large
    ) {
      if let run { AdminAgentRunDetails(session: session, agentID: run.agentID, runID: run.runID) }
    }
  }

  private func stop() {
    actions.run("stop", session, fallback: adminText("specialistTeams.stopFailed")) {
      try await session.post("/api/v1/agents/runs/" + AdminAgentPath.part(root) + "/cancel")
      actions.refresh()
      reload()
    }
  }

  private func node(_ id: String) -> ChatValue? {
    graph["nodes"].items.first { $0["agentId"].text == id }
  }

  @ViewBuilder private func assignment(_ row: ChatValue, _ index: Int) -> some View {
    if let target = node(row["agentId"].text), let parent = node(row["coordinatorAgentId"].text) {
      let runID = row["runId"].text
      let worker = row["worker"] != .null
      let task = row["worker"]["task"].text
      NessieListRow(
        worker ? parent["name"].text : parent["name"].text + " → " + target["name"].text,
        subtitle: AdminAgentWords.joined([
          task.isEmpty ? adminText("specialistTeams.assignment", ["number": AdminAgentWords.number(index + 1)]) : task,
          worker || target["temporary"].yes ? adminText("specialistTeams.temporary") : nil,
          runID.isEmpty ? nil : adminText("specialistTeams.runDetails"),
        ]),
        meta: state(row), leading: .icon(.bot), accessory: runID.isEmpty ? .none : .chevron, subtitleLines: 4,
        action: runID.isEmpty
          ? nil : { run = Run(agentID: target["agentId"].text, runID: runID, name: target["name"].text) })
    }
  }

  private func state(_ row: ChatValue) -> String {
    switch row["worker"]["resultState"].text {
    case "complete": return adminText("specialistTeams.workerOutcome.complete")
    case "partial": return adminText("specialistTeams.workerOutcome.partial")
    case "blocked": return adminText("specialistTeams.workerOutcome.blocked")
    case "waiting": return adminText("specialistTeams.workerOutcome.waiting")
    case "needs_capability": return adminText("specialistTeams.workerOutcome.needs_capability")
    default: break
    }
    switch row["status"].text {
    case "queued": return adminText("specialistTeams.jobStatus.queued")
    case "working": return adminText("specialistTeams.jobStatus.working")
    case "awaiting_input": return adminText("specialistTeams.jobStatus.awaiting_input")
    case "completed": return adminText("specialistTeams.jobStatus.completed")
    case "failed": return adminText("specialistTeams.jobStatus.failed")
    case "cancelled": return adminText("specialistTeams.jobStatus.cancelled")
    default: return AdminAgentHelperWords.run(row["status"].text)
    }
  }
}

/// The tools one run used, what started it and, for Nessie's own operators, where its time went.
private struct AdminAgentRunDetails: View {
  let session: AdminSession
  let agentID: String
  let runID: String

  var body: some View {
    AdminAgentLoad(
      session: session, path: AdminAgentPath.agent(agentID, "/runs/" + AdminAgentPath.part(runID) + "/tools"),
      failure: adminText("specialistTeams.runUnavailable")
    ) { answer in
      if answer["data"].items.isEmpty {
        NessieEmptyState(adminText("agents.tools.noCalls"), icon: .tools)
      } else {
        NessieSection { AdminAgentToolLog(session: session, entries: answer["data"].items) }
      }
    }
    AdminAgentLoad(
      session: session, path: "/api/v1/agents/runs/" + AdminAgentPath.part(runID) + "/started-by", quiet: true
    ) { answer in
      let sources = answer["data"].items
      if !sources.isEmpty {
        NessieSection(adminText("channels.child.thoughtProcess.startedBy")) {
          ForEach(Array(sources.enumerated()), id: \.offset) { _, source in
            NessieListRow(label(source), leading: .icon(.zap), accessory: .chevron) { open(source) }
          }
        }
      }
    }
    if session.viewer.superAdmin { AdminAgentRunTiming(session: session, runID: runID) }
  }

  private func label(_ source: ChatValue) -> String {
    switch source["managedSource"]["kind"].text {
    case "crmWatch": return adminText("commsCrm.watch.open")
    case "ownerSms": return adminText("sms.numberMyPersonal")
    case "guestBooking": return adminText("triggers.managedSource.guestBooking")
    case "agentEmail": return adminText("agents.email.openMailbox")
    default: break
    }
    if source["privateManualStart"].yes { return adminText("triggers.detail.privateManualStart") }
    let name = source["name"].text
    return name.isEmpty ? adminText("channels.child.thoughtProcess.trigger") : name
  }

  private func open(_ source: ChatValue) {
    let managed = source["managedSource"]["href"].text
    session.follow(
      managed.isEmpty ? "/admin/automations/triggers/" + AdminAgentPath.part(source["triggerId"].text) : managed)
  }
}

/// Where a run's time went, stage by stage.
private struct AdminAgentRunTiming: View {
  private struct Stage: Identifiable {
    let id: String
    let label: String
    var details: [String] = []
    let took: Int
  }

  let session: AdminSession
  let runID: String

  var body: some View {
    NessieSectionHeader(adminText("operations.runTiming.title"))
    AdminAgentLoad(
      session: session,
      path: AdminAgentPath.query("/api/v1/billing-platform/ledger/runs/timing", [("runId", runID), ("limit", "1")]),
      failure: adminText("operations.runTiming.loadFailed")
    ) { answer in
      let stages = answer["data"]["runs"].items.first?["stages"] ?? .null
      if stages == .null {
        AdminAgentNote(adminText("operations.runTiming.unavailable"))
      } else {
        let total = duration(max(0, stages["deliveredMs"].count))
        AdminAgentLine(adminText("operations.runTiming.total", ["total": total]))
        NessieSection {
          ForEach(lines(stages)) { stage in
            NessieListRow(
              stage.label, subtitle: stage.details.joined(separator: "\n"), meta: duration(stage.took),
              leading: .icon(.clock), titleLines: 3, subtitleLines: 16)
          }
        }
      }
    }
  }

  private func duration(_ milliseconds: Int) -> String {
    let amount = Double(milliseconds)
    let value: Measurement<UnitDuration>
    var digits = 1
    if milliseconds < 1000 {
      value = Measurement(value: amount, unit: .milliseconds)
      digits = 0
    } else if milliseconds < 60_000 {
      value = Measurement(value: amount / 1000, unit: .seconds)
    } else {
      value = Measurement(value: amount / 60_000, unit: .minutes)
    }
    let formatter = MeasurementFormatter()
    formatter.locale = chatLocale()
    formatter.unitOptions = .providedUnit
    formatter.unitStyle = .short
    formatter.numberFormatter.maximumFractionDigits = digits
    return formatter.string(from: value)
  }

  private func lines(_ stages: ChatValue) -> [Stage] {
    let claimed = stages["runClaimedMs"].count
    let decided = stages["decideClaimedMs"].agentMoment
    let created = stages["runCreatedMs"].agentMoment ?? stages["decidedMs"].agentMoment
    let ready = stages["setupDoneMs"].agentMoment
    let attempts = stages["attempts"].items
    var lines: [Stage] = []
    if let decided {
      lines.append(stage("pickedUp", adminText("operations.runTiming.stage.pickedUp"), 0, decided))
      lines.append(
        stage("deciding", adminText("operations.runTiming.stage.deciding"), decided, created ?? decided))
    }
    lines.append(stage("queued", adminText("operations.runTiming.stage.queued"), created ?? 0, claimed))
    if let ready {
      lines.append(stage("setup", adminText("operations.runTiming.stage.setup"), claimed, ready))
    }
    for (index, attempt) in attempts.enumerated() { lines.append(call(attempt, index)) }
    if stages["deliveryUnmeasured"] == .flag(true) { return lines }
    let last = ([claimed, ready ?? claimed] + attempts.map { $0["resultMs"].count }).max() ?? claimed
    lines.append(
      stage(
        "delivering", adminText("operations.runTiming.stage.delivering"), last, stages["deliveredMs"].count))
    return lines
  }

  private func stage(_ id: String, _ label: String, _ from: Int, _ to: Int) -> Stage {
    Stage(id: id, label: label, took: max(0, to - from))
  }

  /// One question to a model, with what it waited for and how much it was given to read.
  private func call(_ attempt: ChatValue, _ index: Int) -> Stage {
    let sent = attempt["dispatchedMs"].count
    let accepted = attempt["acceptedMs"].agentMoment
    var details = [adminText("operations.runTiming.startedAt", ["at": duration(max(0, sent))])]
    if let taken = attempt["leasedMs"].agentMoment ?? accepted {
      details.append(adminText("operations.runTiming.computerTook", ["wait": duration(max(0, taken - sent))]))
    }
    if let first = attempt["firstFrameMs"].agentMoment {
      let wait = duration(max(0, first - (accepted ?? sent)))
      details.append(adminText("operations.runTiming.firstOutput", ["wait": wait]))
    }
    if let worked = attempt["generationMs"].agentMoment {
      details.append(adminText("operations.runTiming.modelTime", ["time": duration(worked)]))
    }
    let tokens = attempt["promptTokensByAdapter"]
    var all = 0
    if case .object(let given) = tokens { all = given.values.reduce(0) { $0 + $1.count } }
    if all > 0 {
      details.append(adminText("operations.runTiming.promptTokens", ["tokens": AdminAgentWords.number(all)]))
    }
    if let budget = attempt["memoryBudgetTokens"].agentMoment { details += memory(tokens, budget) }
    return Stage(
      id: "call-" + String(index), label: name(attempt), details: details,
      took: max(0, attempt["resultMs"].count - sent))
  }

  private func name(_ attempt: ChatValue) -> String {
    let lane: String
    switch attempt["lane"].text {
    case "local": lane = adminText("operations.runTiming.lane.local")
    case "subscription": lane = adminText("operations.runTiming.lane.subscription")
    default: lane = adminText("operations.runTiming.lane.cloud")
    }
    switch attempt["purpose"].text {
    case "main": return adminText("operations.runTiming.call.main", ["lane": lane])
    case "utility": return adminText("operations.runTiming.call.utility", ["lane": lane])
    case "reviewer": return adminText("operations.runTiming.call.reviewer", ["lane": lane])
    case "follow_up_review": return adminText("operations.runTiming.call.follow_up_review", ["lane": lane])
    case "worker": return adminText("operations.runTiming.call.worker", ["lane": lane])
    default: return adminText("operations.runTiming.call.unfinished", ["lane": lane])
    }
  }

  /// What the run was reminded of, against how much room that has.
  private func memory(_ tokens: ChatValue, _ budget: Int) -> [String] {
    let cards = tokens["memory_cards"].count
    let procedures = tokens["memory_procedures"].count
    let thoughts = tokens["memory_thoughts"].count
    let learned = tokens["memory_learned"].count
    let total = AdminAgentWords.number(cards + procedures + thoughts + learned)
    let facts = tokens["todo_facts"].count
    let checkpoint = tokens["admitted_checkpoint"].count
    func share(_ count: Int) -> [String: String] { ["tokens": AdminAgentWords.number(count)] }
    return [
      adminText(
        "operations.runTiming.memory.total", ["tokens": total, "budget": AdminAgentWords.number(budget)]),
      adminText("operations.runTiming.memory.section.memory_cards", share(cards)),
      adminText("operations.runTiming.memory.section.memory_procedures", share(procedures)),
      adminText("operations.runTiming.memory.section.memory_thoughts", share(thoughts)),
      adminText("operations.runTiming.memory.section.memory_learned", share(learned)),
      adminText("operations.runTiming.memory.section.todo_facts", share(facts)),
      adminText("operations.runTiming.memory.section.admitted_checkpoint", share(checkpoint)),
    ]
  }
}

private extension ChatValue {
  /// A moment that may not have been recorded.
  var agentMoment: Int? {
    if case .number = self { return count }
    return nil
  }
}
