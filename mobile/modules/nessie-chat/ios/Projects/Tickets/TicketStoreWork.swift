import Foundation

private let goalPath = "/api/v1/tasks/goals/ticket_work/"

/// What an agent's work on a ticket does from the ticket: starting it, steering it and reading where
/// it stands (docs/standards/ticket-work.md). Every write here is refused for anyone who cannot edit
/// the ticket's board, and the server decides that live.
extension TicketStore {
  private var workPath: String { taskPath + "/work" }

  /// Asks for the exact preview of what a start would do. The answer comes back with the challenge
  /// that confirms it, so a later edit to the ticket cannot replace what a person approved.
  func reviewStart(triggerID: String) async -> ChatValue? {
    var offer: ChatValue?
    let saved = await write(ticketsText("triggers.ticket.reviewAgain")) {
      offer = try await api.get(workPath + "/start/" + ClientsLink.segment(triggerID) + "/confirmation", "POST", [:])
    }
    return saved ? offer : nil
  }

  /// Starts the ticket with a trigger, against the confirmation its preview gave.
  func startWork(triggerID: String, confirmation: ChatValue) async -> Bool {
    let proof = confirmation["proof"].text
    let nonce = confirmation["nonce"].text
    let expires = ticketsNumber(confirmation["expires"]) ?? 0
    let saved = await write(ticketsText("triggers.ticket.reviewAgain")) {
      _ = try await api.get(
        workPath + "/start/" + ClientsLink.segment(triggerID), "POST",
        ["nonce": nonce, "expires": expires, "proof": proof])
    }
    if saved {
      await reread()
      await readWork()
    }
    return saved
  }

  /// Cancels the agent's pending check-back on this ticket's live work.
  func cancelReminder(_ reminderID: String) async -> Bool {
    let saved = await write(ticketsText("triggers.ticket.workUi.reminderCancelFailed")) {
      _ = try await api.get(workPath + "/reminders/" + ClientsLink.segment(reminderID), "DELETE")
    }
    if saved { await readWork() }
    return saved
  }

  /// Asks the server to look at the ticket's delivery again, with what a person saw of the flows
  /// only a person can perform. Observations are held to the deployed revision they were seen on.
  func checkLive(observations: [[String: Any]]?, expectedSha: String) async -> Bool {
    var body: [String: Any] = [:]
    if let observations {
      body["observations"] = observations
      body["expectedDeployedSha"] = expectedSha
    }
    let saved = await write(ticketsText("verification.checkError")) {
      _ = try await api.get(taskPath + "/live-verification/check", "POST", body)
    }
    await readVerification()
    return saved
  }

  /// Records a merge or assigns an independent tester (`LiveVerificationAuthorityChange`).
  func changeVerificationAuthority(_ change: [String: Any]) async -> Bool {
    let saved = await write(ticketsText("verification.authority.saveError")) {
      _ = try await api.get(taskPath + "/live-verification/authority", "PUT", change)
    }
    if saved { await readVerification() }
    return saved
  }

  /// The coding sessions working the ticket, from its page in Dev.
  /// Whether this team has Dev, by the web's rule. A family has no Dev section.
  func readsDev() async throws -> Bool {
    let context = try await api.get("/api/auth/me")["context"]
    let allowed = context["allowedSections"]
    return context["teamInterface"].text != "family"
      && (allowed == .null || allowed.items.contains(.string("dev")))
  }

  func readWriters() async throws -> [ChatValue] {
    let path = "/api/v1/executors/dev/work/" + ClientsLink.segment(taskID ?? "")
    return try await api.get(path, forceNetwork: true)["sessions"].items
  }

  /// The goal a work record runs by, as the reader may see it.
  func readGoal(_ workID: String) async throws -> ChatValue {
    try await api.get(goalPath + ClientsLink.segment(workID), forceNetwork: true)
  }

  /// Pauses, resumes or stops a goal, against the revision it was read at. The answer is the goal.
  func controlGoal(_ workID: String, revision: Int, action: String) async -> ChatValue? {
    var goal: ChatValue?
    let saved = await write(ticketsText("specialistTeams.goal.failed")) {
      goal = try await api.get(goalPath + ClientsLink.segment(workID), "POST", ["action": action, "revision": revision])
    }
    return saved ? goal : nil
  }

  /// Turns live work into an explicit goal. The answer is the goal.
  func activateGoal(_ workID: String) async -> ChatValue? {
    var goal: ChatValue?
    let saved = await write(ticketsText("specialistTeams.goal.failed")) {
      goal = try await api.get(goalPath + ClientsLink.segment(workID) + "/activate", "POST", [:])
    }
    if saved { await readWork() }
    return saved ? goal : nil
  }
}
