import SwiftUI

/// One viewer-scoped read supplies the research status, delivery details and actions.
/// A DeepWater notice already contains its status in the message.
struct NativeResearchActions: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let message: ChatValue
  /// True for `ResearchNotice`: actions only.
  let notice: Bool
  let navigate: (String) -> Void
  @State private var run: ChatValue = .null
  @State private var loadFailed = false
  @State private var attempt = 0
  @State private var busy: String?
  @State private var problem: String?
  @State private var actionID = CompanionPlans.ActionID()
  @State private var shared: CompanionFile?
  /// The folder of the last file shared, removed when the share sheet closes.
  @State private var lastFile: CompanionFile?
  @State private var copied = false
  @State private var admin = false
  @State private var replacement: Replacement?
  @Environment(\.researchSignOut) private var signOut

  private struct Replacement: Identifiable {
    let id = UUID()
    var topic = ""
    var freshFor = ""
  }

  private var runID: String? { CompanionPlans.researchRunID(message["metadata"], notice: notice) }
  private var path: String { CompanionPlans.researchRuns + (runID ?? "") }

  var body: some View {
    Group {
      if let runID, run["id"].text == runID,
        let plan = CompanionPlans.researchPlan(run, viewer: api.userID, notice: notice) {
        ChatCardShell {
          if !notice { ResearchRunSummary(run: run) }
          content(plan)
        }
      } else if loadFailed {
        ChatCardShell {
          if !notice, !message["content"].text.isEmpty { ChatMarkdown(text: message["content"].text) }
          NativeCardProblem(message: L("Could not load this card."), retry: { attempt += 1 })
        }
      } else if !notice {
        ChatCardShell { ProgressView().accessibilityLabel(L("Loading")) }
      } else {
        LoadStandIn()
      }
    }
    .task(id: (runID ?? "") + "/" + String(attempt)) { await watch() }
    .task {
      let person = try? await api.get("/api/auth/me")
      admin = person?["user"]["roleIds"].items.contains { ["owner", "admin"].contains($0.text) } ?? false
    }
    .sheet(item: $replacement, onDismiss: { attempt += 1 }, content: { asked in
      ChatResearchNewSheet(
        api: api, origin: ResearchOrigin(run["origin"]), topic: asked.topic, freshFor: asked.freshFor,
        navigate: { target in
          replacement = nil
          navigate(target)
        },
        close: { replacement = nil }, signOut: signOut
      )
      .environmentObject(palette)
    })
    .sheet(item: $shared, onDismiss: removeShared, content: { file in CompanionShareSheet(url: file.url) })
  }

  // MARK: Reading

  @MainActor private func watch() async {
    guard runID != nil else { return }
    loadFailed = false
    while !Task.isCancelled {
      await read()
      guard CompanionPlans.researchIsOpen(run) else { return }
      try? await Task.sleep(nanoseconds: 20_000_000_000)
    }
  }

  @MainActor private func read() async {
    guard let runID else { return }
    do {
      let next = try await api.get(path)
      guard !Task.isCancelled else { return }
      guard next["id"].text == runID else { throw ChatFailure(message: L("Could not load this card.")) }
      run = next
      loadFailed = false
    } catch {
      guard !Task.isCancelled else { return }
      run = .null
      loadFailed = true
    }
  }

  // MARK: Words

  private func noun(_ kind: String) -> String {
    switch kind {
    case "full": return L("full report")
    case "summary": return L("research summary")
    default: return L("report")
    }
  }

  private func blockedText(_ block: CompanionPlans.ResearchBlock) -> String {
    switch (block.reason, block.requester) {
    case ("knowledge_destination_unavailable", true):
      return L("Its page in Documents was deleted or changed before the result could be saved. Retry import puts it back.")
    case ("ledger_unavailable", true):
      return L("DeepWater couldn’t hand the report over just now. Retry import to try again.")
    case ("requester_identity_changed", true):
      return L("Start a new research brief to continue. The permission for this one is no longer valid.")
    case ("requester_identity_changed", false):
      return L("The permission for this research is no longer valid. The requester needs to start a new brief.")
    case ("report_expired", _): return L("The report is no longer available to import.")
    case ("report_malformed", _): return L("The report couldn’t be read.")
    default: return L("The result couldn’t be saved to Documents yet. The person who asked for it can retry.")
    }
  }

  private func cancelFailureText(_ code: String) -> String {
    switch code {
    case "unavailable":
      return L("DeepWater could not be reached, so this research was not cancelled. Try again in a few minutes.")
    case "identity_required":
      return L("Your sign-in could not be confirmed, so this research was not cancelled. Sign in again, then try again.")
    case "not_ready":
      return L("DeepWater is not ready for this team right now, so this research was not cancelled.")
    case "forbidden": return L("DeepWater did not accept this cancellation, so the research is still open.")
    default: return L("DeepWater could not cancel this research, so it is still open. Try again.")
    }
  }

  // MARK: Drawing

  @ViewBuilder private func content(_ plan: CompanionPlans.ResearchPlan) -> some View {
    if let agreeing = plan.agreeing {
      CompanionCaption(
        text: agreeing == .agent ? L("An agent is agreeing the brief with DeepWater.")
          : agreeing == .you ? L("You’re agreeing the brief with DeepWater.")
          : L("The brief is being agreed with DeepWater."))
    }
    if plan.summaryNote { CompanionCaption(text: L("Research summary (the full report could not be written).")) }
    if plan.truncated {
      CompanionCaption(
        text: String(format: L("The %@ was too long to keep in full, so the end is missing."), noun(plan.reportKind)))
    }
    if let code = plan.cancelFailure { CompanionCaption(text: cancelFailureText(code), danger: true) }
    if let block = plan.block {
      if !notice { CompanionCaption(text: blockedText(block)) }
      if block.action == .retry {
        NativeCardButton(title: busy == "retry" ? L("Retrying…") : L("Retry import"), disabled: busy != nil) {
          retryDelivery(plan)
        }
      } else if block.action == .newResearch {
        NativeCardButton(title: L("New research")) { replacement = Replacement(freshFor: run.id) }
      }
    }
    if let summary = plan.summary {
      NativeCardButton(title: L("Open summary"), prominent: plan.report == nil) { navigate(summary.path) }
    }
    if let report = plan.report {
      NativeCardButton(
        title: String(format: L("Open the %@ in Documents"), noun(plan.reportKind)), prominent: true
      ) { navigate(report.path) }
    }
    if plan.hasArtifacts { artifacts(plan) }
    if run["status"].text == "failed" && run["requestedByUserId"].text == api.userID
      && run["origin"]["kind"].text == "person" && plan.block?.action != .newResearch {
      NativeCardButton(title: L("Start again")) { replacement = Replacement(topic: run["topic"].text) }
    }
    if !notice {
      NativeCardButton(title: plan.continuesBrief ? L("Continue the brief") : L("View brief")) {
        navigate(plan.briefPath)
      }
    }
    if let problem { NativeCardProblem(message: problem, retry: nil) }
  }

  @ViewBuilder private func artifacts(_ plan: CompanionPlans.ResearchPlan) -> some View {
    if plan.downloadsReport {
      NativeCardButton(
        title: plan.reportKind == "summary" ? L("Download summary (.md)") : L("Download report (.md)"),
        disabled: busy != nil
      ) { download(sources: false) }
    }
    if plan.downloadsSources {
      NativeCardButton(title: L("Download sources (.csv)"), disabled: busy != nil) { download(sources: true) }
    }
    if plan.downloadsReport {
      NativeCardButton(
        title: copied ? L("Copied") : (busy == "copy" ? L("Copying…") : L("Copy markdown")), disabled: busy != nil
      ) { copyMarkdown() }
    }
    if let url = plan.publicURL {
      Link(L("Open on research.deepwater.live"), destination: url).font(.subheadline.weight(.semibold))
        .foregroundStyle(palette.link).frame(minHeight: 44, alignment: .leading)
    }
  }

  // MARK: Pressing

  private func retryDelivery(_ plan: CompanionPlans.ResearchPlan) {
    guard busy == nil else { return }
    busy = "retry"
    problem = nil
    Task {
      defer { busy = nil }
      do {
        let answer = try await api.get(path + "/deliver", "POST", ["actionId": actionID.value])
        actionID.settle(failure: nil)
        if answer["id"].text == runID { run = answer }
        await read()
      } catch {
        actionID.settle(failure: error)
        problem = ResearchWords.refusal(error, .deliver, admin: admin).message
      }
    }
  }

  private func download(sources: Bool) {
    guard busy == nil, runID != nil else { return }
    busy = "download"
    problem = nil
    Task {
      defer { busy = nil }
      do {
        let data = try await api.bytes(path + "/artifacts/" + (sources ? "sources.csv" : "report.md"))
        let file = try CompanionFile.make(data, name: CompanionPlans.researchFileName(run, sources: sources))
        lastFile = file
        shared = file
      } catch {
        problem = L("That file couldn’t be downloaded. Try again.")
      }
    }
  }

  private func copyMarkdown() {
    guard busy == nil, runID != nil else { return }
    busy = "copy"
    problem = nil
    Task {
      defer { busy = nil }
      do {
        let report = try await api.get(path + "/artifacts/report")
        guard !report["markdown"].text.isEmpty else { throw ChatFailure(message: "") }
        UIPasteboard.general.string = report["markdown"].text
        copied = true
        try? await Task.sleep(nanoseconds: 2_000_000_000)
        copied = false
      } catch {
        problem = L("The report couldn’t be read for copying. Try again.")
      }
    }
  }

  private func removeShared() {
    lastFile?.remove()
    lastFile = nil
  }
}

private struct ResearchRunSummary: View {
  @EnvironmentObject private var palette: ChatPalette
  let run: ChatValue

  private func label(_ status: String) -> (text: String, tone: ChatCardTone) {
    switch status {
    case "starting": return (L("Starting"), ChatCardTone.accent)
    case "drafting": return (L("Agreeing the brief"), ChatCardTone.accent)
    case "running": return (L("Researching"), ChatCardTone.accent)
    case "completed": return (L("Finished"), ChatCardTone.success)
    case "failed": return (L("Didn’t finish"), ChatCardTone.danger)
    default: return (L("Cancelled"), ChatCardTone.neutral)
    }
  }

  var body: some View {
    let status = label(run["status"].text)
    let name = [run["title"].text, run["topic"].text].first { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    let sources = run["sourceCount"]
    return VStack(alignment: .leading, spacing: 8) {
      ChatCardHeader(
        eyebrow: L("Research"), title: name ?? L("Research"), pill: status.text, tone: status.tone)
      ResearchProgressRows(run: run)
      if run["status"].text == "failed", !run["failure"]["message"].text.isEmpty {
        Text(run["failure"]["message"].text).font(.caption).foregroundStyle(palette.danger)
      }
      if sources != .null {
        Text(String(format: L("Sources: %lld"), Int64(sources.count))).font(.caption)
          .foregroundStyle(palette.textMuted)
      }
    }
  }
}
