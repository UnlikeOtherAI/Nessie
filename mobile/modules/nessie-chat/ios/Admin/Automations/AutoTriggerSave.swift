import Foundation

/// How a trigger is written: every change of a saved one, and a new one once (`trigger-save-refusal.ts`,
/// `useEmailTriggerSave.ts`).
extension AutoTriggerModel {
  private static let workflows = "/api/v1/workflows/"

  /// Only one save runs at a time, and each carries the whole trigger as it stood.
  func save(_ form: AutoTriggerForm, secret: String) async throws {
    guard let trigger else { return }
    trying()
    let converting = convertsWebhook(form)
    if converting, signed, secret.isEmpty { return }
    var body: [String: Any]
    do {
      body = try form.withCurrentFirstRun(trigger, acceptedEdit: acceptedFirstRunEdit).payload(
        saved: trigger, event: catalogueOffered && !isEmail ? form.event : AutoTriggerForm.openEvent,
        changesVisibility: form.visibility.map { $0 != trigger["visibility"].text } ?? false, secret: "")
    } catch let refusal as AutoFormRefusal {
      return show(refusal)
    }
    if body["description"] == nil { body["description"] = NSNull() }
    if form.enabled == trigger["enabled"].yes { body["enabled"] = nil }
    if visibilityIsChosen, let chosen = form.visibility, chosen != trigger["visibility"].text {
      body["visibility"] = chosen
    }
    if converting, signed { body["webhookSigningSecret"] = secret }
    if !form.workflow, !form.channelID.isEmpty, form.channelID != trigger["targetChannelId"].text, !ownsChannel {
      body["targetChannelId"] = form.channelID
    }
    do {
      let saved = try await session.put(Self.workflows + "triggers/" + Auto.segment(trigger.id), body)
      let own = converting && saved["visibility"].text == "private"
      if own { self.secret = "" }
      if saved.id == trigger.id { finished(saved) }
      settled(saved.id == trigger.id ? saved : nil, firstRunEdit: form.firstRunEdit,
              reconnect: own ? (signed ? "signed" : "bearer") : nil)
    } catch {
      if converting, signed, refusals(error).contains(where: { $0["path"].text == "webhookSigningSecret" }) {
        secretError = adminText("triggers.visibility.webhookSigningSecretReused")
        return
      }
      showRefusal(error)
      throw error
    }
  }

  private func convertsWebhook(_ form: AutoTriggerForm) -> Bool {
    trigger?["type"].text == "webhook" && trigger?["visibility"].text == "team" && visibilityIsChosen
      && form.visibility == "private"
  }

  /// A signature the person typed for a team webhook that becomes theirs.
  func replaceSignature() {
    let typed = secret.trimmingCharacters(in: .whitespacesAndNewlines)
    guard (16...2048).contains(typed.count) else {
      secretError = adminText("triggers.sentry.secretRequired")
      return
    }
    secretError = nil
    let sent = form
    saver.save { try await self.save(sent, secret: typed) }
  }

  func saveSentrySecret() {
    guard let trigger else { return }
    let typed = secret.trimmingCharacters(in: .whitespacesAndNewlines)
    guard typed.count >= 16 else {
      secretError = adminText("triggers.sentry.secretRequired")
      return
    }
    secretError = nil
    secretResult = nil
    work.run("secret", session, fallback: adminText("triggers.sentry.secretFailed")) { [self] in
      try await session.put(
        Self.workflows + "triggers/" + Auto.segment(trigger.id), ["webhookSigningSecret": typed])
      secret = ""
      secretResult = adminText("triggers.sentry.secretUpdated")
    }
  }

  // MARK: Creating

  func create() {
    errors = [:]
    formError = nil
    joinID = ""
    secretError = nil
    work.run("create", session) { [self] in
      if isEmail { return try await createEmail() }
      let typed = secret.trimmingCharacters(in: .whitespacesAndNewlines)
      var body: [String: Any]
      do {
        body = try form.payload(
          saved: nil, event: catalogueOffered ? form.event : AutoTriggerForm.openEvent, changesVisibility: false,
          secret: typed)
        if visibilityIsChosen { body["visibility"] = visibility }
        body["type"] = form.type
        try place(&body)
      } catch let refusal as AutoFormRefusal {
        return show(refusal)
      }
      let holder = form.workflow ? "workflow-installations/" + Auto.segment(form.installationID)
        : "agents/" + Auto.segment(form.agentID)
      do {
        let made = try await session.post(Self.workflows + holder + "/triggers", body)
        secret = ""
        finished(made)
      } catch {
        showRefusal(error)
      }
    }
  }

  private func place(_ body: inout [String: Any]) throws {
    if form.workflow {
      body["visibility"] = nil
      if form.installationID.isEmpty { throw AutoFormRefusal(adminText("triggers.errors.chooseWorkflow")) }
      return
    }
    if form.agentID.isEmpty { throw AutoFormRefusal(adminText("triggers.errors.chooseAgent")) }
    if ownsChannel { return }
    if form.channelID.isEmpty { throw AutoFormRefusal(adminText("triggers.errors.chooseChannel")) }
    body["targetChannelId"] = form.channelID
    if reportsAlone { body["conversation"] = "own" }
  }

  /// A mailbox a person's assistant or an agent reads. Creating stays shut while it may not be read.
  var mailboxBlocked: Bool {
    guard creating, isEmail, let choice = form.email?.choice(mailboxes.value(mailboxesPath)) else { return false }
    return choice["readerEligible"] == .flag(false) && !clientsEmail
  }

  private func createEmail() async throws {
    guard let email = form.email else { return }
    func refuse(_ text: String) { formError = text }
    if email.account.id.isEmpty { return refuse(adminText("triggers.emailReceived.chooseMailbox")) }
    if mailboxBlocked { return refuse(adminText("triggers.emailReceived.readAccessRequired")) }
    let name = form.name.trimmingCharacters(in: .whitespacesAndNewlines)
    if !clientsEmail, name.isEmpty { return refuse(adminText("triggers.errors.nameRequired")) }
    let answers = assistant && email.behavior != "review"
    if answers, email.sender.id.isEmpty { return refuse(adminText("triggers.emailReceived.chooseCorrespondent")) }
    var body: [String: Any] = [
      "account": Auto.raw(email.account), "name": name.isEmpty ? adminText("triggers.emailReceived.label") : name,
      "instructions": clientsEmail ? "" : form.prompt, "replyBehavior": email.behavior
    ]
    if answers { body["senderAccount"] = Auto.raw(email.sender) }
    let room = assistant ? Auto.filled(target?.channelID) ?? form.channelID : form.channelID
    if !clientsEmail, !room.isEmpty { body["targetChannelId"] = room }
    if reportsAlone { body["conversation"] = "own" }
    let saved: ChatValue
    do {
      saved = try await session.post(Self.workflows + "agents/" + Auto.segment(form.agentID) + "/email-trigger", body)
    } catch {
      let code = (error as? ChatFailure)?.code ?? ""
      if code == "EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED" { joinID = room }
      let words = Self.emailWords(code)
      // The choices were stale: read again so the mailbox's line can offer to hand it over.
      if ["EMAIL_TRIGGER_INBOX_OVERRIDE", "EMAIL_TRIGGER_READER_CONFLICT"].contains(code) {
        await mailboxes.reload(session)
      }
      return refuse(words ?? session.errorMessage(error, fallback: adminText("triggers.errors.saveFailed")))
    }
    if saved["kind"].text == "clients" {
      close()
      return session.open(saved["source"]["settingsUrl"].text)
    }
    let made = saved["trigger"]
    if answers, email.behavior == "automatic" {
      do {
        try await AutoEmailReplies.allow(session, trigger: made.id, sender: email.sender, duration: email.duration)
      } catch {
        if (error as? ChatFailure)?.code == "EMAIL_REPLY_PERMISSION_EXISTS" {
          return refuse(adminText("emailTriggerReplies.conflict"))
        }
        return refuse(session.errorMessage(error, fallback: adminText("emailTriggerReplies.failed")))
      }
    }
    finished(made)
  }

  private static func emailWords(_ code: String) -> String? {
    switch code {
    case "EMAIL_TRIGGER_INBOX_OVERRIDE", "EMAIL_TRIGGER_READER_CONFLICT":
      return adminText("triggers.emailReceived.routingConflict")
    case "EMAIL_TRIGGER_DESTINATION_UNAVAILABLE": return adminText("triggers.emailReceived.destinationUnavailable")
    case "EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED":
      return adminText("triggers.emailReceived.destinationJoinRequired")
    case "EMAIL_TRIGGER_DESTINATION_CONFLICT": return adminText("triggers.emailReceived.destinationConflict")
    case "EMAIL_TRIGGER_CORRESPONDENT_REQUIRED": return adminText("triggers.emailReceived.chooseCorrespondent")
    case "EMAIL_TRIGGER_AUTOMATIC_UNAVAILABLE": return adminText("triggers.emailReceived.automaticUnavailable")
    case "EMAIL_TRIGGER_UNAVAILABLE": return adminText("triggers.emailReceived.sourceUnavailable")
    case "EMAIL_TRIGGER_AUTHORITY_UNAVAILABLE": return adminText("triggers.emailReceived.sourceError")
    case "EMAIL_TRIGGER_READER_ACCESS_REQUIRED": return adminText("triggers.emailReceived.readAccessRequired")
    default: return nil
    }
  }

  // MARK: What the server refused

  private func refusals(_ error: Error) -> [ChatValue] {
    guard let failure = error as? ChatFailure, failure.code == "TRIGGER_CONFIG_REFUSED" else { return [] }
    return failure.details["refusals"].items
  }

  private var refusalFields: [String] {
    switch form.type {
    case "document_changed":
      return [
        "targetChannelId", "spaceId", "folderPageId", "pageIds", "labels", "kinds", "fireOn", "quietSeconds",
        "includeAgentEdits", "instructions"
      ]
    case "event" where event != nil: return ["event", "targetChannelId"] + (event?.fields ?? [])
    default:
      return [
        "boardId", "admission", "typeIds", "onAssignment", "pickup", "follow", "endOn", "instructions",
        "boardResearch", "targetChannelId"
      ]
    }
  }

  private func showRefusal(_ error: Error) {
    let failure = error as? ChatFailure
    let code = failure?.code ?? ""
    if code == "BOARD_RESEARCH_AUTHORITY_REFUSED" {
      let reason = failure?.details["reason"].text
      errors = ["boardResearch": reason == "unavailable" ? adminText("triggers.ticket.research.authorityUnavailable")
        : reason == "missing" ? adminText("triggers.ticket.research.authorityMissing")
        : adminText("triggers.ticket.research.authorityRefused")]
      formError = adminText("triggers.errors.fixMarkedFields")
      return
    }
    guard code == "TRIGGER_CONFIG_REFUSED" else {
      if isEmail, code == "EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED" { joinID = form.channelID }
      formError = (isEmail ? Self.emailWords(code) : nil)
        ?? session.errorMessage(error, fallback: adminText("triggers.errors.saveFailed"))
      return
    }
    var placed: [String: String] = [:]
    var rest: [String] = []
    for refusal in refusals(error) {
      let path = refusal["path"].text
      let reason = Self.ticketWords(refusal["code"].text) ?? refusal["reason"].text
      let root = String(path.prefix { $0 != "." && $0 != "[" })
      if refusalFields.contains(root) {
        placed[root] = placed[root].map { $0 + " " + reason } ?? reason
      } else {
        rest.append(path + ": " + refusal["reason"].text)
      }
    }
    errors = placed
    formError = rest.isEmpty ? adminText("triggers.errors.fixMarkedFields") : rest.joined(separator: " ")
  }

  private static func ticketWords(_ code: String) -> String? {
    switch code {
    case "assignmentConflict": return adminText("triggers.ticket.assignmentConflict")
    case "manualConflict": return adminText("triggers.ticket.manualConflict")
    case "nativeOnly": return adminText("triggers.ticket.nativeOnly")
    case "noEpicTypes": return adminText("triggers.ticket.noEpicTypes")
    default: return nil
    }
  }
}

/// The permission that lets an assistant answer one correspondent by itself (`email-reply-consent.ts`).
enum AutoEmailReplies {
  static let durations = ["10m", "today", "30d", "forever"]

  static func path(_ trigger: String) -> String {
    "/api/v1/workflows/triggers/" + Auto.segment(trigger) + "/email-replies"
  }

  static func word(_ duration: String) -> String {
    Auto.word(Auto.adminKey("emailTriggerReplies.duration" + duration), or: duration)
  }

  /// Asked for and allowed at once: the person who presses is the one who decides.
  @discardableResult
  static func allow(
    _ session: AdminSession, trigger: String, sender: ChatValue, duration: String, project: String = ""
  ) async throws -> ChatValue {
    var body: [String: Any] = ["senderAccount": Auto.raw(sender)]
    if !project.isEmpty { body["projectId"] = project }
    let view = try await session.post(path(trigger) + "/request", body)
    let asked = view["requests"].items.first {
      $0["state"].text == "pending" && AutoEmailForm.same($0["scope"]["senderAccount"], sender)
        && $0["scope"]["projectId"].text == project
    }
    guard let asked else { throw AutoFormRefusal(adminText("emailTriggerReplies.failed")) }
    return try await session.post(
      path(trigger) + "/" + Auto.segment(asked.id) + "/approve", ["duration": duration])
  }
}
