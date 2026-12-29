import SwiftUI

/// An outcome job an agent started (`metadata.outcomeJobId`). The message holds only the job's id; the
/// viewer-scoped `GET /api/v1/agents/outcome-jobs/:id` says what this person may see and press, so a job whose access
/// changed, or that they may not read, shows only that it is unavailable. The setup proposal, waiting access,
/// delivered work, the team and the Save team, Finish and Stop presses are the web card's, one for one. The setup
/// review itself stays in the original conversation.
struct NativeOutcomeCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let message: ChatValue
  let navigate: (String) -> Void
  @State private var job: ChatValue = .null
  @State private var goal: ChatValue = .null
  @State private var team: ChatValue = .null
  @State private var unavailable = false
  @State private var origin: String?
  @State private var busy: String?
  @State private var problem: String?
  @State private var shared: CompanionFile?
  @State private var lastFile: CompanionFile?

  private var jobID: String? { CompanionPlans.outcomeJobID(message["metadata"]) }

  var body: some View {
    NativeCardPanel {
      if let jobID, job["id"].text == jobID {
        details(job, plan: CompanionPlans.outcomePlan(job))
      } else if unavailable || jobID == nil {
        fallback
      } else {
        ProgressView().frame(maxWidth: .infinity).accessibilityLabel(L("Loading"))
      }
    }
    .task(id: jobID ?? "") { await load() }
    .sheet(item: $shared, onDismiss: removeShared, content: { file in CompanionShareSheet(url: file.url) })
  }

  // MARK: Reading

  /// The job's own words are gone with the card, so an unreadable job shows the message's text beside why.
  @ViewBuilder private var fallback: some View {
    if !message["content"].text.isEmpty { ChatMarkdown(text: message["content"].text) }
    Text(L("This job is unavailable or your access has changed.")).font(.caption).foregroundStyle(palette.textMuted)
    if let jobID, goal["owner"]["id"].text == jobID {
      NativeGoalControls(api: api, goal: goal, busy: $busy, onChanged: { await load(forceNetwork: true) })
    }
    if jobID != nil { NativeCardButton(title: L("Try again")) { Task { await load(forceNetwork: true) } } }
  }

  @MainActor private func load(forceNetwork: Bool = false) async {
    guard let jobID else { return }
    do {
      let next = try await api.get("/api/v1/agents/outcome-jobs/" + jobID, forceNetwork: forceNetwork)
      guard next["id"].text == jobID else {
        throw ChatFailure(message: L("This job is unavailable or your access has changed."))
      }
      job = next
      goal = .null
      unavailable = false
      await readOrigin(next)
      team = (try? await api.get("/api/v1/agents/outcome-jobs/" + jobID + "/graph")) ?? .null
    } catch {
      if Task.isCancelled { return }
      // A job that cannot be read may still have a goal the viewer may stop; read it by itself.
      job = .null
      unavailable = true
      goal = (try? await api.get("/api/v1/tasks/goals/outcome_job/" + jobID, forceNetwork: forceNetwork)) ?? .null
    }
  }

  @MainActor private func readOrigin(_ job: ChatValue) async {
    let thread = job["originThreadId"].text
    guard CompanionPlans.isUUID(thread), origin == nil,
      let record = try? await api.get("/api/v1/agents/threads/" + thread + "/conversation"),
      CompanionPlans.isUUID(record["channel"]["id"].text), record.id == thread
    else { return }
    origin = "/channels/" + record["channel"]["id"].text + "/threads/" + thread
  }

  // MARK: Drawing

  private func statusLabel(_ status: String) -> String {
    switch status {
    case "planning": return L("Planning")
    case "awaiting_setup": return L("Needs your review")
    case "working": return L("Working")
    case "needs_access": return L("Needs access")
    case "completed": return L("Completed")
    case "stopped": return L("Stopped")
    default: return status
    }
  }

  @ViewBuilder private func jobStatus(_ job: ChatValue) -> some View {
    // A paused goal still belongs to a working job. The goal shows its own state below.
    if job["goal"]["revision"].count == 0 || job["status"].text != "working" {
      NativeCardStatus(text: statusLabel(job["status"].text))
    }
  }

  @ViewBuilder private func details(_ job: ChatValue, plan: CompanionPlans.OutcomePlan) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      ViewThatFits(in: .horizontal) {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Text(job["title"].text).font(.headline).foregroundStyle(palette.text)
          Spacer(minLength: 8)
          jobStatus(job)
        }
        VStack(alignment: .leading, spacing: 4) {
          Text(job["title"].text).font(.headline).foregroundStyle(palette.text)
          jobStatus(job)
        }
      }.accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
      let objective = job["goal"]["objective"].text.isEmpty ? job["outcome"].text : job["goal"]["objective"].text
      if !objective.isEmpty { Text(objective).font(.subheadline).foregroundStyle(palette.textMuted) }
    }
    let revision = job["goal"]["revision"].count
    if revision > 0 {
      NativeGoalControls(api: api, goal: job["goal"], busy: $busy, onChanged: { await load(forceNetwork: true) })
    }
    if plan.hasSetup { setup(job, plan: plan) }
    if team != .null {
      NativeCardDiagram.team(team)
      Text(NativeCardDiagram.legend(temporary: team["edges"].items.contains { $0["temporary"].yes }))
        .font(.caption).foregroundStyle(palette.textMuted)
    }
    if !plan.access.isEmpty { access(job, plan: plan) }
    if !job["artifacts"].items.isEmpty { delivered(job) }
    actions(job, plan: plan)
    if let problem { NativeCardProblem(message: problem, retry: nil) }
  }

  @ViewBuilder private func setup(_ job: ChatValue, plan: CompanionPlans.OutcomePlan) -> some View {
    let proposal = job["setup"]["proposal"]
    let actions = proposal["scope"]["allowedActions"].items.map(\.text).filter { !$0.isEmpty }
    let audience = proposal["scope"]["audience"]["kind"].text == "private" ? L("private") : L("project")
    Divider()
    CompanionCaption(
      text: String(format: L("Team setup: %@"), plan.setupApproved ? L("approved") : L("proposed")))
    CompanionCaption(
      text: ([
        String(format: L("Specialists: %lld"), Int64(proposal["members"].items.count)),
        actions.isEmpty ? L("No external actions") : actions.joined(separator: ", "),
        String(format: L("Audience: %@"), audience)
      ]).joined(separator: " · "))
    let deliverables = proposal["deliverables"].items.map(\.text).filter { !$0.isEmpty }
    if !deliverables.isEmpty {
      Text(L("Deliverables")).font(.caption.weight(.semibold)).foregroundStyle(palette.text)
      ForEach(Array(deliverables.enumerated()), id: \.offset) { _, item in
        CompanionCaption(text: "• " + item)
      }
    }
    if !job["profileDetails"].items.isEmpty {
      Text(L("Selected model profiles")).font(.caption.weight(.semibold)).foregroundStyle(palette.text)
      ForEach(Array(job["profileDetails"].items.enumerated()), id: \.offset) { _, profile in
        VStack(alignment: .leading, spacing: 2) {
          Text(profile["label"].text).font(.caption.weight(.semibold)).foregroundStyle(palette.text)
          CompanionCaption(
            text: String(
              format: L("%@ / %@ · revision %@"), profile["provider"].text, profile["model"].text,
              String(profile["revisionId"].text.prefix(8))))
          if !profile["guidance"].text.isEmpty { CompanionCaption(text: profile["guidance"].text) }
        }
      }
    }
    if !plan.setupApproved {
      CompanionCaption(text: L("Review the setup proposal in this conversation before the team starts."))
      if let origin {
        NativeCardButton(title: L("Change setup in the original conversation")) { navigate(origin) }
      }
    }
  }

  @ViewBuilder private func access(_ job: ChatValue, plan: CompanionPlans.OutcomePlan) -> some View {
    Divider()
    Text(L("Needs access")).font(.caption.weight(.semibold)).foregroundStyle(palette.text)
    ForEach(plan.access, id: \.id) { block in
      VStack(alignment: .leading, spacing: 4) {
        CompanionCaption(text: block.text)
        if let setup = block.setupPath { NativeCardButton(title: L("Open setup")) { navigate(setup) } }
        if block.resumable {
          NativeCardButton(
            title: busy == "resume:" + block.id ? L("Resuming…") : L("Resume"), disabled: busy != nil
          ) { resume(block.id, error: L("Could not resume yet. Check access and try again.")) }
        }
      }
    }
  }

  @ViewBuilder private func delivered(_ job: ChatValue) -> some View {
    Divider()
    Text(L("Delivered work")).font(.caption.weight(.semibold)).foregroundStyle(palette.text)
    ForEach(Array(job["artifacts"].items.enumerated()), id: \.offset) { _, artifact in
      let title = artifact["summary"].text.isEmpty ? artifact["kind"].text : artifact["summary"].text
      VStack(alignment: .leading, spacing: 2) {
        artifactLink(artifact, title: title)
        CompanionCaption(text: artifact["verifiedAt"].text.isEmpty ? L("Awaiting verification") : L("Verified"))
      }
    }
  }

  @ViewBuilder private func artifactLink(_ artifact: ChatValue, title: String) -> some View {
    let link = CompanionPlans.outcomeLink(artifact["href"].text)
    if let path = link.path {
      let prefix = "/api/attachments/"
      if path.hasPrefix(prefix), CompanionPlans.isSafeID(String(path.dropFirst(prefix.count))) {
        Button { download(path, name: title) } label: {
          Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(palette.link)
            .frame(minHeight: 44, alignment: .leading).multilineTextAlignment(.leading)
        }.buttonStyle(.plain).disabled(busy != nil)
      } else if !path.hasPrefix("/api/") {
        Button { navigate(path) } label: {
          Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(palette.link)
            .frame(minHeight: 44, alignment: .leading).multilineTextAlignment(.leading)
        }.buttonStyle(.plain)
      } else {
        Text(title).font(.subheadline).foregroundStyle(palette.text)
      }
    } else if let url = link.url {
      Link(title, destination: url).font(.subheadline.weight(.semibold)).foregroundStyle(palette.link)
        .frame(minHeight: 44, alignment: .leading)
    } else {
      Text(title).font(.subheadline).foregroundStyle(palette.text)
    }
  }

  @ViewBuilder private func actions(_ job: ChatValue, plan: CompanionPlans.OutcomePlan) -> some View {
    let any = plan.teamPath != nil || (origin != nil && plan.setupApproved) || plan.canSaveTeam || plan.canFinish
      || plan.canStop
    if any {
      Divider()
      if let team = plan.teamPath { NativeCardButton(title: L("Open team and work")) { navigate(team) } }
      if let origin, plan.setupApproved {
        NativeCardButton(title: L("Open original conversation")) { navigate(origin) }
      }
      if plan.canSaveTeam {
        NativeCardButton(title: busy == "save-team" ? L("Saving…") : L("Save this team"), disabled: busy != nil) {
          post("save-team", error: L("Could not save the team."))
        }
      }
      if plan.canFinish {
        NativeCardButton(title: busy == "finish" ? L("Finishing…") : L("Finish"), disabled: busy != nil) {
          post("finish", error: L("Could not finish the job."))
        }
      }
      if plan.canStop {
        NativeCardButton(
          title: busy == "stop" ? L("Stopping…") : L("Stop"), role: .destructive, disabled: busy != nil
        ) {
          post("stop", error: L("Could not stop the job."))
        }
      }
    }
  }

  // MARK: Pressing

  private func post(_ action: String, error fallback: String) {
    guard busy == nil, let jobID else { return }
    busy = action
    problem = nil
    Task {
      defer { busy = nil }
      do {
        try await api.get("/api/v1/agents/outcome-jobs/" + jobID + "/" + action, "POST", [:])
        await load()
      } catch {
        problem = fallback
      }
    }
  }

  private func resume(_ block: String, error fallback: String) {
    guard busy == nil, let jobID, CompanionPlans.isSafeID(block) else { return }
    busy = "resume:" + block
    problem = nil
    Task {
      defer { busy = nil }
      do {
        try await api.get("/api/v1/agents/outcome-jobs/" + jobID + "/access/" + block + "/resume", "POST", [:])
        await load()
      } catch {
        problem = fallback
      }
    }
  }

  private func download(_ path: String, name: String) {
    guard busy == nil else { return }
    busy = "download"
    problem = nil
    Task {
      defer { busy = nil }
      do {
        let data = try await api.bytes(path)
        let file = try CompanionFile.make(data, name: name.isEmpty ? "file" : name)
        lastFile = file
        shared = file
      } catch {
        problem = L("That file couldn’t be downloaded. Try again.")
      }
    }
  }

  private func removeShared() {
    lastFile?.remove()
    lastFile = nil
  }
}

/// A goal's state, what it is waiting on, its criteria and the presses the server allows for it
/// (`POST /api/v1/tasks/goals/:kind/:id`, carrying the revision the viewer read).
struct NativeGoalControls: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let goal: ChatValue
  @Binding var busy: String?
  let onChanged: () async -> Void
  @State private var problem: String?

  private func stateLabel(_ state: String) -> String {
    switch state {
    case "active": return L("Active")
    case "waiting": return L("Waiting")
    case "paused": return L("Paused")
    case "blocked": return L("Blocked")
    case "budget_limited": return L("Budget limited")
    case "complete": return L("Complete")
    case "cancelled": return L("Cancelled")
    default: return state
    }
  }

  var body: some View {
    let revision = goal["revision"].count
    if revision > 0 {
      VStack(alignment: .leading, spacing: 6) {
        Divider()
        if goal["owner"]["kind"].text == "ticket_work", !goal["objective"].text.isEmpty {
          Text(goal["objective"].text).font(.subheadline).foregroundStyle(palette.text)
        }
        Text(stateLabel(goal["state"].text)).font(.caption.weight(.semibold)).foregroundStyle(palette.text)
        if !goal["blocker"].text.isEmpty { CompanionCaption(text: goal["blocker"].text) }
        ForEach(Array(goal["criteria"].items.enumerated()), id: \.offset) { _, criterion in
          CompanionCaption(text: "• " + criterion["requirement"].text)
        }
        ForEach(CompanionPlans.goalControls(goal), id: \.self) { action in
          NativeCardButton(title: title(action), role: action == "stop" ? .destructive : nil, disabled: busy != nil) {
            press(action)
          }
        }
        if goal["canStop"].yes, !goal["criteria"].items.isEmpty {
          CompanionCaption(text: L("Ask in this conversation to amend the goal."))
        }
        if let problem { CompanionCaption(text: problem, danger: true) }
      }
    }
  }

  private func title(_ action: String) -> String {
    switch action {
    case "pause": return L("Pause")
    case "resume": return L("Resume")
    default: return L("Stop")
    }
  }

  private func press(_ action: String) {
    let owner = goal["owner"]
    guard busy == nil, CompanionPlans.isSafeID(owner["kind"].text),
      CompanionPlans.isSafeID(owner["id"].text) else { return }
    busy = "goal:" + action
    problem = nil
    Task {
      defer { busy = nil }
      do {
        try await api.get(
          "/api/v1/tasks/goals/" + owner["kind"].text + "/" + owner["id"].text, "POST",
          ["revision": goal["revision"].count, "action": action])
      } catch {
        guard api.isActive, !(error is CancellationError), !Task.isCancelled else { return }
        problem = L("Goal action failed")
      }
      await onChanged()
    }
  }
}
