import SwiftUI

/// What DeepWater research says when it cannot do something, in the web's words
/// (`brief-action-errors.ts`, `ResearchReadinessScreen.tsx`); never the server's own.
@MainActor enum ResearchWords {
  enum Action { case create, reply, start, cancel, deliver }

  struct Refusal {
    let message: String
    /// The request may have been taken, so the same action key is sent again.
    let retrySame: Bool
  }

  static func readiness(_ state: String, admin: Bool) -> (title: String, message: String) {
    switch (state, admin) {
    case ("team_off", true):
      (L("DeepWater is off"), L("DeepWater is off for this team. Turn it on to start research from any conversation."))
    case ("team_off", false):
      (L("DeepWater is off"), L("DeepWater is off for this team. Ask a team owner or admin to turn it on."))
    case ("contract_outdated", true):
      (L("DeepWater needs updating"),
        L("DeepWater needs updating for this team before research can start. Updating takes a moment."))
    case ("contract_outdated", false):
      (L("DeepWater needs updating"),
        L("DeepWater needs updating for this team. Ask a team owner or admin to update it."))
    case ("account_not_linked", _):
      (L("Sign in to use DeepWater"), L("""
        Your sign-in isn’t linked to your organization’s account for this team. Sign in again with your \
        organization account to start research.
        """))
    default:
      (L("DeepWater isn’t available"),
        L("DeepWater can’t be reached for this team right now. Try again in a little while."))
    }
  }

  static func refusal(_ error: Error, _ action: Action, admin: Bool) -> Refusal {
    let failure = error as? ChatFailure
    let code = failure?.code ?? ""
    let status = failure?.status
    // An answer that could not be read: the server took the action, and the same key replays it.
    if error is DecodingError || code == "INVALID_RESPONSE" {
      return Refusal(
        message: action == .create
          ? L("Nessie opened the brief, but its answer couldn’t be read. Press Plan with DeepWater again to open it.")
          : L("Nessie took that, but its answer couldn’t be read. Here is where it stands now."),
        retrySame: true)
    }
    if status == nil && code.isEmpty {
      return Refusal(
        message: action == .create
          ? L("""
            Nessie didn’t answer. Check your connection, then press Plan with DeepWater again — if your brief \
            was already opened, that same brief opens.
            """)
          : L("Nessie didn’t answer. Check your connection, then try again."),
        retrySame: true)
    }
    if let message = refused(code, action, reason: failure?.details["reason"].text ?? "", admin: admin) {
      return Refusal(message: message, retrySame: false)
    }
    if let status, status >= 500 {
      return Refusal(message: L("Nessie couldn’t take that just now. Try again."), retrySame: true)
    }
    return Refusal(message: L("That couldn’t be done. Try again."), retrySame: false)
  }

  private static func refused(_ code: String, _ action: Action, reason: String, admin: Bool) -> String? {
    switch code {
    case "DEEP_WATER_BRIEF_REVISION_CONFLICT":
      return L("The brief changed just before you sent that. Check it, then try again.")
    case "DEEP_WATER_BRIEF_BUSY": return busy(action)
    case "DEEP_WATER_BRIEF_NOT_EDITABLE": return L("This brief can’t be changed any more.")
    case "DEEP_WATER_BRIEF_INCOMPLETE": return L("Add at least one pillar before you start the research.")
    case "DEEP_WATER_BRIEF_THREAD_FORBIDDEN":
      return L("You can’t post in this conversation, so research can’t be started from it.")
    case "DEEP_WATER_TEAM_MISMATCH":
      return L("This conversation belongs to another team. Switch to that team to start research here.")
    case "DEEP_WATER_NOT_READY":
      guard ["team_off", "contract_outdated", "account_not_linked", "unavailable"].contains(reason) else {
        return L("DeepWater isn’t ready for your team right now.")
      }
      return readiness(reason, admin: admin).message
    case "DEEP_WATER_RESEARCH_NOT_FOUND": return L("This research isn’t available to you any more.")
    case "DEEP_WATER_RUN_NOT_CANCELLABLE": return L("This research can’t be cancelled now.")
    case "DEEP_WATER_DELIVERY_NOT_BLOCKED": return L("This research no longer needs retrying.")
    case "SECRET_INTERCEPTED":
      return L("That looks like it contains a password or key. Remove it, then send again.")
    case "THREAD_NOT_FOUND": return L("This conversation isn’t available any more.")
    default: return nil
    }
  }

  private static func busy(_ action: Action) -> String {
    switch action {
    case .cancel:
      L("DeepWater is still opening this brief, so it can’t be stopped yet. Try again in a few minutes.")
    case .reply, .start:
      L("DeepWater is still working on the last change to this brief. Try again once it has answered.")
    default: L("DeepWater is busy just now. Try again in a moment.")
    }
  }

  static func sourcesFound(_ count: Int) -> String {
    let language = chatLocale().language.languageCode?.identifier ?? "en"
    let form = count == 1 ? "one" : language == "cs" && (2...4).contains(count) ? "few" : "other"
    return String(format: L("deepWater.sourcesFound_" + form), String(count))
  }

  static func stage(_ id: String) -> String? {
    switch id {
    case "setup": L("Setup")
    case "search": L("Search")
    case "research": L("Research")
    case "summary": L("Compile summary")
    case "final_report": L("Compile final report")
    default: nil
    }
  }

  static func stageState(_ state: String) -> String {
    switch state {
    case "active": L("In progress")
    case "completed": L("Completed")
    case "failed": L("Failed")
    case "stopped": L("Stopped")
    case "skipped": L("Skipped")
    default: L("Pending")
    }
  }
}

/// The stages the server says a research has reached and, while it is under way, how far it is.
struct ResearchProgressRows: View {
  @EnvironmentObject private var palette: ChatPalette
  let run: ChatValue

  private var underway: Bool { ["starting", "running"].contains(run["status"].text) }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(Array(run["stages"].items.enumerated()), id: \.offset) { _, stage in
        if run["outputTier"].text != "summary" || stage["id"].text != "final_report",
          let label = ResearchWords.stage(stage["id"].text) {
          HStack {
            Text(label).font(.subheadline).foregroundStyle(palette.text)
            Spacer()
            Text(ResearchWords.stageState(stage["state"].text))
              .font(.caption.weight(.medium))
              .foregroundStyle(stage["state"].text == "failed" ? palette.danger : palette.textMuted)
          }
        }
      }
      if underway { progress }
    }
  }

  @ViewBuilder private var progress: some View {
    let progress = run["progress"]
    if case .number(let percent) = progress["percent"] {
      ProgressView(value: min(max(percent, 0), 100), total: 100).tint(palette.link)
    }
    if !progress["note"].text.isEmpty {
      Text(progress["note"].text).font(.caption).foregroundStyle(palette.textMuted)
    }
    TimelineView(.periodic(from: .now, by: 1)) { tick in
      let facts = facts(at: tick.date)
      if !facts.isEmpty {
        Text(facts).font(.caption).monospacedDigit().foregroundStyle(palette.textMuted)
      }
    }
  }

  private func facts(at now: Date) -> String {
    var facts: [String] = []
    if case .number(let found) = run["progress"]["sourcesFound"] {
      facts.append(ResearchWords.sourcesFound(Int(found)))
    }
    if let since = chatDate(run["startedAt"].text) {
      facts.append(String(format: L("Running for %@"), ResearchElapsed.words(now.timeIntervalSince(since))))
    }
    return facts.joined(separator: " · ")
  }
}

private struct ResearchSignOutKey: EnvironmentKey {
  static let defaultValue: (() -> Void)? = nil
}

extension EnvironmentValues {
  /// "Sign in again" for a research whose account is not linked; the page that can sign out sets it.
  var researchSignOut: (() -> Void)? {
    get { self[ResearchSignOutKey.self] }
    set { self[ResearchSignOutKey.self] = newValue }
  }
}
