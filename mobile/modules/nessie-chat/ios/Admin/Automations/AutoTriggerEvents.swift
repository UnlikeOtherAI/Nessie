import Foundation

/// The fields of a trigger that waits for an event or an email (`TriggerEvent.tsx`, `TriggerEmail.tsx`).
extension AutoTriggerModel {
  var eventItems: [AutoItem] {
    var items: [AutoItem] = []
    if creating, !form.workflow {
      var offered = [("email_received", adminText("triggers.emailReceived.label"))]
      if catalogueOffered { offered += AutoTriggerEvent.all.map { ($0.name, $0.label) } }
      offered.append((AutoTriggerForm.openEvent, adminText("triggers.fields.internalEventOpen")))
      items.append(.select(
        "event", adminText("triggers.fields.internalEvent"),
        isEmail ? "email_received" : event?.name ?? AutoTriggerForm.openEvent, offered
      ) { [weak self] next in
        self?.change {
          $0.email = next == "email_received" ? AutoEmailForm() : nil
          $0.event = next == "email_received" ? AutoTriggerForm.openEvent : next
          $0.values = [:]
        }
      })
    } else if let event {
      items.append(.row("event", adminText("triggers.fields.internalEvent"), detail: event.label))
    }
    items += refused("event")
    if isEmail { return items + emailItems }
    guard let event else { return items + openEventItems }
    items.append(.notice("event-description", event.about))
    switch event.name {
    case "social.page_comment": items += commentItems
    case "board.issue_arrived": items += issueItems
    case "clients.support_triage": items += supportItems
    default: break
    }
    return items + instructionItems
  }

  private var openEventItems: [AutoItem] {
    var items: [AutoItem] = [.notice("open-event", adminText("triggers.fields.eventIntro"))]
    if !form.workflow {
      items.append(typed(
        "prompt", adminText("triggers.fields.instructions"), \.prompt, area: true,
        help: adminText("triggers.fields.instructionsHelp"), verbatim: false))
    }
    items.append(typed(
      "events", adminText("triggers.fields.eventNames"), \.events, area: true,
      placeholder: "task.state_changed\nworkflow.completed", help: adminText("triggers.fields.onePerLine")))
    items.append(typed(
      "filter", adminText("triggers.fields.eventFilterJson"), \.filter, area: true,
      placeholder: "{\"status\": \"failed\"}", help: adminText("triggers.fields.eventFilterHelp")))
    return items
  }

  // MARK: Catalogue events

  private func value(_ key: String) -> String { form.values[key]?.text ?? "" }

  private func put(_ values: [String: String], typed: Bool = false) {
    change(typed: typed) { form in
      for (key, value) in values { form.values[key] = .string(value) }
    }
  }

  private var instructionItems: [AutoItem] {
    let issue = event?.name == "board.issue_arrived"
    let support = event?.name == "clients.support_triage"
    // The mode is always posted: what a person sees chosen is what the trigger holds.
    let comment = event?.name == "social.page_comment"
    var items: [AutoItem] = []
    for field in ["mode", "endpointId", "projectId", "boardId", "sourceId"] { items += refused(field) }
    items.append(.field("instructions", adminText("triggers.fields.instructions"), AutoField(
      value: form.values["instructions"]?["general"].text ?? "", area: true,
      placeholder: issue ? adminText("triggers.fields.issueInstructionsExample")
        : support ? adminText("triggers.support.example") : "",
      detail: issue ? adminText("triggers.fields.issueInstructionsHelp")
        : adminText("triggers.fields.instructionsHelp"),
      error: errors["instructions"],
      change: { [weak self] text in
        let blank = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        self?.change(typed: true) {
          if comment, $0.values["mode"] == nil { $0.values["mode"] = .string("suggest") }
          $0.values["instructions"] = blank ? nil : .object(["general": .string(text)])
        }
      })))
    return items
  }

  private var commentItems: [AutoItem] {
    let names = ["facebook": "Facebook", "instagram": "Instagram"]
    let answer = endpoints.value(endpointsPath)
    let rows = (answer?["endpoints"].items ?? []).filter {
      $0["canManageAgents"].yes && names[$0["provider"].text] != nil
    }
    let mode = value("mode") == "automatic" ? "automatic" : "suggest"
    func words(_ row: ChatValue) -> [String: String] {
      ["label": row["label"].text, "provider": names[row["provider"].text] ?? row["provider"].text]
    }
    var items: [AutoItem] = [.select(
      "endpoint", adminText("triggers.fields.channel"), value("endpointId"),
      rows.filter { $0["commentsAllowed"].yes }.map {
        ($0.id, adminText("triggers.fields.commentChannelOption", words($0)))
      },
      empty: adminText("triggers.fields.commentChannelPlaceholder")
    ) { [weak self] id in self?.put(["mode": mode, "endpointId": id]) }]
    items += rows.filter { !$0["commentsAllowed"].yes }.map { row -> AutoItem in
      .notice("reconnect-" + row.id, adminText("triggers.fields.commentChannelNeedsReconnect", words(row)), .warning)
    }
    items.append(.notice("comment-help", answer != nil && rows.isEmpty
      ? adminText("triggers.fields.commentChannelNone") : adminText("triggers.fields.commentChannelHelp")))
    items.append(.select("comment-mode", adminText("triggers.fields.mode"), mode, [
      ("suggest", adminText("triggers.fields.modeSuggest")), ("automatic", adminText("triggers.fields.modeAutomatic"))
    ]) { [weak self] next in self?.put(["mode": next]) })
    items.append(.notice("mode-help", mode == "suggest"
      ? adminText("triggers.fields.commentModeSuggestHelp") : adminText("triggers.fields.commentModeAutomaticHelp")))
    return items
  }

  private func projectChoice(_ alsoClears: String) -> AutoItem {
    .select(
      "project", adminText("triggers.fields.issueProject"), value("projectId"), choices(registry.projects),
      empty: adminText("triggers.fields.issueProjectPlaceholder")
    ) { [weak self] id in self?.put(["projectId": id, alsoClears: ""]) }
  }

  private var openBoard: AutoItem {
    .button("open-board", adminText("triggers.fields.issueOpenBoard")) { [weak self] in
      guard let self else { return }
      session.open("/projects/" + Auto.segment(value("projectId")) + "/board")
    }
  }

  private var issueItems: [AutoItem] {
    let writable = sources.rows(sourcesPath).filter {
      $0["provider"].text == "github" && $0["writeMode"].text == "read_write"
        && $0["healthState"].text != "paused" && $0["container"]["kind"].text == "repository"
    }
    let none = sources.value(sourcesPath) != nil && writable.isEmpty
    var items = [projectChoice("sourceId")]
    items.append(.select(
      "source", adminText("triggers.fields.issueSource"), value("sourceId"), choices(writable),
      empty: adminText("triggers.fields.issueSourcePlaceholder")
    ) { [weak self] id in self?.put(["sourceId": id]) })
    items.append(.notice("source-help", none
      ? adminText("triggers.fields.issueSourceNone") : adminText("triggers.fields.issueArrivalHelp")))
    if none { items.append(openBoard) }
    return items
  }

  private var supportItems: [AutoItem] {
    let answer = endpoints.value(endpointsPath)
    let rows = (answer?["endpoints"].items ?? []).filter {
      $0["canManageAgents"].yes && $0["status"].text == "active" && $0["audience"].text != "personal"
    }
    let native = boardRows.filter { $0["managedSourceId"].text.isEmpty }
    let none = boards.value(boardsPath) != nil && native.isEmpty
    var items: [AutoItem] = [.select(
      "endpoint", adminText("triggers.fields.channel"), value("endpointId"), rows.map { ($0.id, $0["label"].text) },
      empty: adminText("triggers.support.chooseChannel")
    ) { [weak self] id in self?.put(["endpointId": id]) }]
    items.append(.notice("channel-info", answer != nil && rows.isEmpty
      ? adminText("triggers.support.noChannel") : adminText("triggers.support.channelHelp")))
    items.append(projectChoice("boardId"))
    items.append(.select(
      "board", adminText("triggers.ticket.board"), value("boardId"), choices(native),
      empty: adminText("triggers.support.chooseBoard")
    ) { [weak self] id in self?.put(["boardId": id]) })
    items.append(.notice("board-info", none
      ? adminText("triggers.support.noBoard") : adminText("triggers.support.boardHelp")))
    if none { items.append(openBoard) }
    return items
  }

  // MARK: Email

  private var mailbox: ChatValue? { form.email?.choice(mailboxes.value(mailboxesPath)) }

  private func email(_ edit: @escaping (inout AutoEmailForm) -> Void) {
    change { form in
      guard var email = form.email else { return }
      edit(&email)
      form.email = email
    }
  }

  private var behaviors: [(String, String)] {
    var rows = [("review", adminText("triggers.emailReceived.review"))]
    let choice = mailbox
    if !creating || choice != nil && (assistant || !(choice?["clientsEndpointId"].text.isEmpty ?? true)) {
      rows.append(("draft", adminText("triggers.emailReceived.draft")))
    }
    if assistant, !creating || choice?["automaticReplyEligible"].yes == true {
      rows.append(("automatic", adminText("triggers.emailReceived.automatic")))
    }
    return rows
  }

  private var emailItems: [AutoItem] {
    guard let now = form.email else { return [] }
    let choice = mailbox
    var items: [AutoItem] = [.notice(
      "email-intro", adminText("triggers.emailReceived.intro", ["name": agentName]))]
    items += mailboxItems(choice)
    items += answerItems(now, choice)
    if let choice, creating, !clientsEmail, !choice["readerEligible"].yes {
      items.append(.notice("blocked", adminText("triggers.emailReceived.readAccessRequired"), .danger))
      items.append(.button("access-link", adminText("triggers.emailReceived.openAccountAccess")) { [weak self] in
        self?.session.open(AutoEmailForm.settings(choice))
      })
    }
    if clientsEmail {
      items.append(.notice("clients-info", adminText("triggers.emailReceived.clientsInstructions")))
      items.append(.button("clients-link", adminText("triggers.emailReceived.instructionsLink")) { [weak self] in
        guard let self else { return }
        session.open("/admin/agents/" + Auto.segment(form.agentID) + "?tab=instructions")
      })
    } else {
      items.append(typed(
        "email-prompt", adminText("triggers.fields.instructions"), \.prompt, area: true, verbatim: false))
    }
    if !creating {
      items.append(.notice("source", now.legacy ? adminText("triggers.emailReceived.legacy")
        : adminText("triggers.emailReceived.sourceLocked")))
    } else if let choice {
      items += AutoInbox(
        account: choice, agentID: form.agentID, agentName: agentName,
        role: clientsEmail ? .clients : assistant ? .watch : .reader
      ).items(session, routing: mailRouting, work: work) { [weak self] in
        guard let self else { return }
        await mailboxes.reload(session)
      }
    }
    return items
  }

  private func mailboxItems(_ choice: ChatValue?) -> [AutoItem] {
    var items: [AutoItem] = []
    let label = adminText("triggers.emailReceived.mailbox")
    if creating {
      let rows = (mailboxes.value(mailboxesPath)?["accounts"].items ?? []).filter {
        !assistant || $0["personal"].yes
      }
      items.append(.select(
        "mailbox", label, choice.map(AutoEmailForm.routeID) ?? "",
        rows.map { (AutoEmailForm.routeID($0), $0["label"].text) },
        empty: adminText("triggers.emailReceived.chooseMailbox")
      ) { [weak self] id in
        let account = rows.first { AutoEmailForm.routeID($0) == id }?["account"] ?? .null
        self?.email {
          $0.account = account
          $0.sender = .null
        }
      })
    } else {
      items.append(.row(
        "mailbox", label, detail: choice?["label"].text ?? adminText("triggers.emailReceived.sourceUnavailable")))
    }
    if mailboxes.failure != nil {
      items.append(.notice("email-error", adminText("triggers.emailReceived.sourceError"), .danger))
      items.append(.button("retry-account", adminText("triggers.emailReceived.retry")) { [weak self] in
        guard let self else { return }
        Task { await self.mailboxes.reload(self.session) }
      })
    } else if mailboxesPath != nil, mailboxes.pending {
      items.append(.loading("email-loading"))
    }
    return items
  }

  private func answerItems(_ now: AutoEmailForm, _ choice: ChatValue?) -> [AutoItem] {
    var items: [AutoItem] = []
    let action = adminText("triggers.emailReceived.action")
    if creating {
      items.append(.select("reply", action, now.behavior, behaviors) { [weak self] next in
        self?.email { $0.behavior = next }
      })
    } else {
      items.append(.row("reply", action, detail: behaviors.first { $0.0 == now.behavior }?.1))
    }
    guard assistant, now.behavior != "review" || !creating && now.sender != .null else { return items }
    let answer = mailboxes.value(mailboxesPath)
    let sender = now.correspondent(answer).map { AutoEmailForm.address($0["label"].text) }
    let title = adminText("triggers.emailReceived.correspondent")
    if creating {
      let rows = answer?["correspondents"].items ?? []
      items.append(.select(
        "sender", title, now.sender == .null ? "" : AutoEmailForm.routeID(.object(["account": now.sender])),
        rows.map { (AutoEmailForm.routeID($0), AutoEmailForm.address($0["label"].text)) },
        empty: adminText("triggers.emailReceived.chooseAddress")
      ) { [weak self] id in
        let account = rows.first { AutoEmailForm.routeID($0) == id }?["account"] ?? .null
        self?.email { $0.sender = account }
      })
    } else {
      items.append(.row("sender", title, detail: sender ?? adminText("triggers.emailReceived.sourceUnavailable")))
    }
    guard let from = choice.map({ AutoEmailForm.address($0["label"].text) }) else { return items }
    items.append(.notice(
      "sender-info", adminText("triggers.emailReceived.correspondentHelp", ["address": from])))
    guard now.behavior == "automatic" else { return items }
    if let sender {
      items.append(.notice("scope", adminText(
        "emailTriggerReplies.scope", ["agent": agentName, "sender": sender, "account": from])))
    }
    if creating {
      items.append(.select(
        "duration", adminText("emailTriggerReplies.duration"), now.duration,
        AutoEmailReplies.durations.map { ($0, AutoEmailReplies.word($0)) }
      ) { [weak self] next in self?.email { $0.duration = next } })
    }
    return items
  }

  /// The mailbox's own folder choices, read only when somebody else answers it already.
  var mailRoutingPath: String? {
    guard creating, let choice = mailbox else { return nil }
    let inbox = AutoInbox(
      account: choice, agentID: form.agentID, agentName: agentName,
      role: clientsEmail ? .clients : assistant ? .watch : .reader)
    return inbox.handover == nil ? nil : inbox.path
  }
}
