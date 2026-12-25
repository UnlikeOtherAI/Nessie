import Foundation

/// Who answers a mailbox's new email ahead of this agent, and the one change that hands it over
/// (`email-inbox-handover.ts`, `useInboxAnswer`).
struct AutoInbox {
  enum Role { case reader, watch, clients }

  let account: ChatValue
  let agentID: String
  let agentName: String
  let role: Role

  private var incoming: ChatValue { account["incomingMailActions"] }
  private var inbox: String { Auto.filled(incoming["inboxFolderId"].text) ?? "INBOX" }
  var path: String {
    "/api/v1/identity/accounts/" + Auto.segment(AutoEmailForm.routeID(account)) + "/mail-automation"
  }

  /// The agent, or `none`, that keeps this one from the inbox. nil: nothing stands in the way.
  var handover: String? {
    let folder = incoming["inboxFolderAction"].text
    let usual = incoming["defaultAction"].text
    if role == .reader {
      if folder != "inherit", folder != agentID { return folder }
      return usual != "none" && usual != agentID ? usual : nil
    }
    let action = incoming["inboxEffectiveAction"].text
    let taken = action != "none" && (role == .watch || action != agentID || incoming["inboxReaderHasTrigger"].yes)
    return taken ? action : nil
  }

  private func next(_ routing: ChatValue) -> [String: Any] {
    var body = Auto.body(routing)
    var folders = Auto.body(routing["folderActions"])
    if role == .reader {
      let folder = incoming["inboxFolderAction"].text
      let usual = incoming["defaultAction"].text
      if usual != "none", usual != agentID { body["defaultAction"] = agentID }
      if folder != "inherit", folder != agentID { folders[inbox] = nil }
    } else {
      folders[inbox] = "none"
    }
    body["folderActions"] = folders
    return body.filter { ["defaultAction", "folderActions", "inboxAgentIds"].contains($0.key) }
  }

  @MainActor func items(
    _ session: AdminSession, routing: AutoQuery, work: AutoWork, done: @escaping @MainActor () async -> Void
  ) -> [AutoItem] {
    let primary = account["clientsResponder"]
    // Another Clients responder is never replaced from here: that choice lives with the Clients roles.
    if role == .clients, !primary["agentId"].text.isEmpty, primary["agentId"].text != agentID {
      return [
        .notice("primary", adminText("triggers.emailReceived.answeredBy", ["name": primary["name"].text])),
        .button("roles", adminText("triggers.emailReceived.clientsRoles")) {
          session.open("/comms/accounts/" + Auto.segment(account["clientsEndpointId"].text))
        }
      ]
    }
    guard let blocker = handover else { return [] }
    let current = routing.value(path)
    let known = current?["agents"].items.first { $0.id == blocker }?["name"].text
    let reader = account["currentReader"]
    let name = Auto.filled(known) ?? (reader["agentId"].text == blocker ? Auto.filled(reader["name"].text) : nil)
      ?? adminText("triggers.emailReceived.anotherAgent")
    var items: [AutoItem] = [.notice("handover", blocker == "none" ? adminText("triggers.emailReceived.inboxOff")
      : adminText("triggers.emailReceived.answeredBy", ["name": name]))]
    if let current, current["canManage"].yes {
      items.append(.button(
        "hand-over", adminText("triggers.emailReceived.answerInstead", ["name": agentName]), disabled: work.busy
      ) {
        work.run("hand-over", session, fallback: adminText("triggers.errors.saveFailed")) {
          routing.replace(try await session.put(path, next(current)))
          await done()
        }
      })
    }
    if let error = work.error { items.append(.notice("handover-error", error, .danger)) }
    return items
  }
}
