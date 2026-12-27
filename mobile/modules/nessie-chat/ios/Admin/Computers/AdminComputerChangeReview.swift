import NessieUI
import SwiftUI

private struct AdminComputerChangeData {
  let change: ChatValue
  let revisions: [ChatValue]
  let agents: [ChatValue]
  let users: [ChatValue]
}

private struct AdminComputerChangeWords {
  let title: String
  let description: String
  let action: String
  let reviewable: Bool
}

/// One prepared change to a computer: what it does, what it grants and the person's own confirmation.
struct AdminComputerChangeReview: View {
  let session: AdminSession
  let changeID: String
  /// Held in memory only.
  let token: String
  /// Called with the confirmed change's terms, or with `.null` when it was cancelled.
  let done: (ChatValue) -> Void
  @State private var password = ""
  @State private var challenge = AdminComputerChallenge()
  @State private var busy = false
  @State private var error = ""

  private var path: String { "/api/v1/executors/executor-access-changes/" + adminSegment(changeID) }

  var body: some View {
    AdminComputerLoad(
      id: changeID, failure: adminText("executors.review.loadFailed"), load: read
    ) { data in
      review(data)
    }
  }

  private func read() async throws -> AdminComputerChangeData {
    let change = try await session.get(path)
    let access = try? await session.get(adminComputerPath(change["executorId"].text, "/access"))
    let agents = try? await session.get("/api/v1/agents?scope=all")
    let terms = change["change"]
    var users: [ChatValue] = []
    if terms["kind"].text == "private_assignment" {
      users = (try? await session.get("/api/v1/identity/users"))?.items ?? []
    }
    return AdminComputerChangeData(
      change: change, revisions: access?["descriptorRevisions"].items ?? [],
      agents: agents?.items ?? [], users: users)
  }

  private func words(_ data: AdminComputerChangeData) -> AdminComputerChangeWords {
    let terms = data.change["change"]
    let principal = terms["assignment"] != .null ? terms["assignment"] : terms["principal"]
    var agentID = terms["agentId"].text
    if agentID.isEmpty { agentID = principal["agentId"].text }
    let agent = data.agents.first { $0.id == agentID }?["name"].text ?? ""
    let person = data.users.first { $0.id == principal["userId"].text }?["displayName"].text ?? ""
    switch terms["kind"].text {
    case "lifecycle" where ["pause", "resume", "revoke", "remove", "drain"].contains(terms["action"].text):
      let action = terms["action"].text
      let title = adminText("executors.change.\(action).title")
      return AdminComputerChangeWords(
        title: title, description: adminText("executors.change.\(action).description"), action: title,
        reviewable: true)
    case "descriptor_review":
      let approve = terms["status"].text == "active"
      return AdminComputerChangeWords(
        title: approve
          ? adminText("executors.change.descriptor.approveTitle")
          : adminText("executors.change.descriptor.disableTitle"),
        description: approve
          ? adminText("executors.change.descriptor.approveDescription")
          : adminText("executors.change.descriptor.disableDescription"),
        action: approve
          ? adminText("executors.change.descriptor.approve")
          : adminText("executors.change.descriptor.disable"),
        reviewable: true)
    case "agent_executor_access", "agent_executor_grant", "agent_operation_grant":
      return grantWords(terms, agent: agent)
    case "private_assignment":
      return assignmentWords(terms, name: principalName(terms, agent: agent, person: person))
    case "standing_policy":
      return standingWords(terms, agent: agent)
    default:
      return AdminComputerChangeWords(
        title: adminText("executors.change.unknown.title"),
        description: adminText("executors.change.unknown.description"),
        action: adminText("executors.change.unknown.confirm"), reviewable: false)
    }
  }

  private func principalName(_ terms: ChatValue, agent: String, person: String) -> String {
    let value = terms["action"].text == "set" ? terms["assignment"] : terms["principal"]
    return value["principalKind"].text == "agent" ? agent : person
  }

  private func grantWords(_ terms: ChatValue, agent: String) -> AdminComputerChangeWords {
    let allowed = terms["state"].text == "allowed"
    var description = adminText("executors.change.grant.missing")
    if !agent.isEmpty {
      description = allowed
        ? adminText("executors.change.grant.allowed", ["name": agent])
        : adminText("executors.change.grant.removed", ["name": agent])
      let key = terms["operationKey"].text
      if !key.isEmpty {
        let operation = adminText("executors.operations.\(key)")
        description += " " + adminText("executors.change.grant.permission", ["operation": operation])
      }
    }
    return AdminComputerChangeWords(
      title: allowed
        ? adminText("executors.change.grant.addTitle") : adminText("executors.change.grant.removeTitle"),
      description: description,
      action: allowed
        ? adminText("executors.change.access.allow") : adminText("executors.change.access.remove"),
      reviewable: !agent.isEmpty)
  }

  private func assignmentWords(_ terms: ChatValue, name: String) -> AdminComputerChangeWords {
    let remove = terms["action"].text == "remove"
    var description = adminText("executors.change.assignment.missing")
    if !name.isEmpty {
      if remove {
        description = adminText("executors.change.assignment.lose", ["name": name])
      } else if terms["assignment"]["role"].text == "admin" {
        description = adminText("executors.change.assignment.manage", ["name": name])
      } else {
        description = adminText("executors.change.assignment.use", ["name": name])
      }
    }
    return AdminComputerChangeWords(
      title: remove
        ? adminText("executors.change.assignment.removeTitle")
        : adminText("executors.change.assignment.changeTitle"),
      description: description,
      action: remove
        ? adminText("executors.change.access.remove") : adminText("executors.change.access.allow"),
      reviewable: !name.isEmpty)
  }

  private func standingWords(_ terms: ChatValue, agent: String) -> AdminComputerChangeWords {
    let labels = terms["summary"]["machineLabels"].items.map(\.text).filter { !$0.isEmpty }
    let trigger = terms["summary"]["triggerName"].text
    let formatter = ListFormatter()
    formatter.locale = chatLocale()
    let machines = formatter.string(from: labels) ?? ""
    let ready = !agent.isEmpty && !trigger.isEmpty && !machines.isEmpty
    let values = ["name": agent, "trigger": trigger, "machines": machines]
    return AdminComputerChangeWords(
      title: adminText("executors.change.standing.title"),
      description: ready
        ? adminText("executors.change.standing.description", values)
        : adminText("executors.change.standing.missing"),
      action: adminText("executors.change.standing.allow"), reviewable: ready)
  }

  @ViewBuilder private func review(_ data: AdminComputerChangeData) -> some View {
    let copy = words(data)
    let terms = data.change["change"]
    let named = terms["kind"].text == "descriptor_review"
      ? data.revisions.first { $0["revision"].count == terms["revision"].count } : nil
    let whole = ["agent_executor_access", "agent_executor_grant"].contains(terms["kind"].text)
      && terms["state"].text == "allowed"
    let latest = data.revisions.max { $0["revision"].count < $1["revision"].count }
    let found = terms["kind"].text != "descriptor_review" || named != nil
    let ready = !whole || latest?["reviewStatus"].text == "active"
    NessiePageHeader(copy.title, subtitle: copy.description)
    if let named { AdminComputerPermissionRows(revision: named, whole: false) }
    if whole, ready, let latest { AdminComputerPermissionRows(revision: latest, whole: true) }
    if !found || !ready {
      NessieNotice(adminText("executors.review.permissionsUnavailable"), tone: .danger).nessiePageMargin()
    }
    confirmation(data.change, copy: copy, permitted: copy.reviewable && found && ready)
  }

  @ViewBuilder private func confirmation(
    _ change: ChatValue, copy: AdminComputerChangeWords, permitted: Bool
  ) -> some View {
    let fresh = change["requiresFreshVerification"].yes
    let method = change["verificationMethod"].text
    let sso = fresh && method == "sso_code"
    let unavailable = fresh && method != "password" && !sso
    if unavailable {
      NessieNotice(adminText("executors.review.verificationUnsupported"), tone: .danger).nessiePageMargin()
    }
    if token.isEmpty {
      NessieNotice(adminText("executors.review.missingAccess"), tone: .danger).nessiePageMargin()
    } else if change["status"].text == "pending" {
      let possible = permitted && !unavailable && !busy
      if fresh && !unavailable && !sso && possible {
        NessieFormField(adminText("executors.review.currentPassword")) {
          NessieTextField(adminText("executors.review.currentPassword"), text: $password, isSecure: true)
        }
        .nessiePageMargin()
      }
      if sso && possible {
        if challenge.started {
          AdminComputerCodeFields(challenge: $challenge) { Task { await send() } }
        } else {
          AdminComputerNote(adminText("executors.review.verifyDescription"))
        }
      }
      if !error.isEmpty { NessieNotice(error, tone: .danger).nessiePageMargin() }
      if possible {
        AdminComputerButton(
          title: sso && !challenge.started ? adminText("executors.review.sendCode") : copy.action, busy: busy
        ) {
          if sso && !challenge.started {
            Task { await send() }
          } else {
            Task { await confirm(change, sso: sso, fresh: fresh) }
          }
        }
      }
      AdminComputerButton(title: adminText("executors.review.cancelChange"), variant: .secondary) {
        Task { await reject() }
      }
    }
  }

  @MainActor private func perform(_ fallback: String, _ work: () async throws -> Void) async {
    guard !busy else { return }
    busy = true
    error = ""
    defer { busy = false }
    do { try await work() } catch let failure {
      error = session.errorMessage(failure, fallback: fallback)
    }
  }

  @MainActor private func send() async {
    await perform(adminText("executors.review.resendFailed")) {
      let reply = try await session.post(path + "/verification", ["confirmationToken": token])
      challenge = AdminComputerChallenge(reply)
    }
  }

  @MainActor private func confirm(_ change: ChatValue, sso: Bool, fresh: Bool) async {
    if sso && !challenge.complete {
      error = adminText("executors.review.confirmFailed")
      return
    }
    await perform(adminText("executors.review.confirmFailed")) {
      var body: [String: Any] = ["confirmationToken": token]
      if sso { body["ssoVerification"] = challenge.verification } else if fresh { body["currentPassword"] = password }
      try await session.post(path + "/confirm", body)
      password = ""
      challenge = AdminComputerChallenge()
      done(change["change"])
    }
  }

  @MainActor private func reject() async {
    await perform(adminText("executors.review.rejectFailed")) {
      try await session.post(path + "/reject", ["confirmationToken": token])
      done(.null)
    }
  }
}
