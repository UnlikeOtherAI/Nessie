import Combine
import Foundation

/// Whether a private scheduled task may run on its owner's own plan, and whether its reports count in the
/// weekly review (`ScheduledPermissions`, `usePersonalPermission`, `useWeeklyRows`).
@MainActor final class AutoSchedulePermission: ObservableObject {
  private let grant = AutoQuery()
  private let weekly = AutoQuery()
  private let availability = AutoQuery()
  private let granting = AutoWork()
  private let sharing = AutoWork()
  /// Pressed while the computer had still to agree. The grant is made as soon as it does.
  @Published private var waiting = false
  @Published private var saving: Bool?
  @Published private var refused = false
  @Published private var weeklyRefused = false
  private var links: [AnyCancellable] = []

  init() {
    links = [grant.objectWillChange, weekly.objectWillChange, availability.objectWillChange].map { change in
      change.sink { [weak self] _ in self?.objectWillChange.send() }
    }
    links += [granting.objectWillChange, sharing.objectWillChange].map { change in
      change.sink { [weak self] _ in self?.objectWillChange.send() }
    }
  }

  private static func base(_ trigger: ChatValue) -> String {
    "/api/v1/workflows/triggers/" + Auto.segment(trigger.id)
  }

  /// Reads both permissions, and the first again while a computer has still to agree.
  func watch(_ session: AdminSession, _ trigger: ChatValue) async {
    guard trigger["type"].text == "scheduled" else { return }
    let agent = trigger["agentId"].text
    let own = trigger["visibility"].text == "private"
    let path = Self.base(trigger) + "/personal-inference-authorization"
    async let first: Void = grant.load(session, path)
    async let second: Void = weekly.load(session, own ? Self.base(trigger) + "/weekly-projection" : nil)
    async let third: Void = availability.load(
      session, agent.isEmpty ? nil : "/api/v1/agents/" + Auto.segment(agent) + "/availability")
    _ = await (first, second, third)
    settle(session, trigger)
    while !Task.isCancelled {
      try? await Task.sleep(for: .seconds(5))
      guard !Task.isCancelled else { return }
      if session.active, grant.data?["status"].text == "local_consent_required", !granting.busy {
        await grant.reload(session)
        settle(session, trigger)
      }
    }
  }

  private func settle(_ session: AdminSession, _ trigger: ChatValue) {
    guard waiting, grant.failure == nil, let state = grant.data, state["canAuthorize"].yes,
      state["status"].text == "needs_authorization"
    else { return }
    waiting = false
    change(session, trigger, true)
  }

  private func change(_ session: AdminSession, _ trigger: ChatValue, _ authorize: Bool) {
    guard let state = grant.data, !granting.busy else { return }
    refused = false
    saving = authorize
    let revision = Auto.raw(state["revision"])
    let path = Self.base(trigger) + "/personal-inference-authorization"
    granting.run("grant", session) { [self] in
      defer { saving = nil }
      do {
        try await session.post(path, ["authorize": authorize, "expectedRevision": revision])
      } catch {
        refused = true
      }
      await grant.reload(session)
    }
  }

  func items(_ session: AdminSession, _ trigger: ChatValue, agent: String) -> [AutoItem] {
    guard trigger["type"].text == "scheduled" else { return [] }
    return personal(session, trigger, agent: agent) + shared(session, trigger)
  }

  private func personal(_ session: AdminSession, _ trigger: ChatValue, agent: String) -> [AutoItem] {
    guard let state = grant.data, state["eligible"].yes, state["usesChatgpt"].yes || state["canRevoke"].yes
    else { return [] }
    let away = ["source_unavailable", "not_connected"]
    let status = grant.failure == nil ? state["status"].text : "source_unavailable"
    let pending = waiting && status == "local_consent_required"
    let revocable = state["canRevoke"].yes
    // A grant kept while its source is away resumes with it, so it still reads as on.
    let kept = revocable && away.contains(status)
    let isOn = saving ?? (status == "authorized" || pending || kept)
    let canTurnOn = status == "local_consent_required" || state["canAuthorize"].yes && grant.failure == nil
    let locked = granting.busy || (isOn ? !pending && !revocable : !canTurnOn)
    let inference = availability.data?["inference"] ?? .null
    let computer = inference["provider"].text == "executor/chatgpt" ? inference : .null
    var items: [AutoItem] = []
    items.append(.toggle(
      "personal", agent.isEmpty ? adminText("triggers.personal.labelNoName")
        : adminText("triggers.personal.label", ["name": agent]),
      isOn, detail: adminText("triggers.personal.description"),
      run: locked ? nil : { [weak self] in
        guard let self else { return }
        refused = false
        if !isOn, status == "local_consent_required" {
          waiting = true
        } else if isOn, pending {
          waiting = false
        } else {
          change(session, trigger, !isOn)
        }
      }))
    if pending {
      items.append(.notice("waiting", computer == .null ? adminText("triggers.personal.waitingNoName")
        : adminText("triggers.personal.waiting", ["computer": computer["computerLabel"].text])))
    } else if away.contains(status) {
      let executor = computer["executorId"].text
      let detail = status == "not_connected" ? adminText("triggers.personal.status.not_connected")
        : adminText("triggers.personal.status.source_unavailable")
      items.append(.row("computer", adminText("triggers.personal.openComputer"), detail: detail) {
        session.open(executor.isEmpty ? "/admin/personal/computers"
          : "/admin/computers/" + Auto.segment(executor))
      })
    }
    if refused { items.append(.notice("personal-error", adminText("triggers.personal.error"), .danger)) }
    return items
  }

  private func shared(_ session: AdminSession, _ trigger: ChatValue) -> [AutoItem] {
    guard trigger["visibility"].text == "private", let state = weekly.data else { return [] }
    let isOn = state["canWithdraw"].yes
    guard isOn || state["eligible"].yes else { return [] }
    let scope = state["expectedScope"].text
    let zone = state["cadence"]["timezone"].text
    let cron = state["cadence"]["cron"].text
    let stale = isOn && !state["authorized"].yes
    let detail = stale ? adminText("triggers.weeklyProjection.stale")
      : adminText("triggers.weeklyProjection.description", [
        "channel": state["channel"].text, "zone": zone,
        "cron": cron.isEmpty ? "" : ConversationTriggerFacts.schedule(cron, zone: nil, locale: chatLocale())
      ])
    let locked = scope.isEmpty || sharing.busy || weekly.fetching || weekly.failure != nil
    let path = Self.base(trigger) + "/weekly-projection"
    var items: [AutoItem] = [.toggle(
      "weekly", adminText("triggers.weeklyProjection.label"), isOn, detail: detail,
      run: locked ? nil : { [weak self] in
        guard let self else { return }
        weeklyRefused = false
        sharing.run("weekly", session) { [self] in
          do {
            try await session.post(path, ["authorize": !isOn, "expectedScope": scope])
          } catch {
            self.weeklyRefused = true
          }
          await self.weekly.reload(session)
        }
      })]
    if weeklyRefused {
      items.append(.notice("weekly-error", adminText("triggers.weeklyProjection.error"), .danger))
    }
    return items
  }
}

/// What the owner lets an assistant answer by itself on one email watch (`useReplyConsent`). Approval is the
/// owner's own press; a request the agent made is answered here too.
@MainActor final class AutoReplyConsent: ObservableObject {
  private let permission = AutoQuery()
  private let projects = AutoQuery()
  private let routing = AutoQuery()
  private let handing = AutoWork()
  @Published private var project = ""
  @Published private var duration = "30d"
  @Published private var busy = false
  @Published private var error: Error?
  private var links: [AnyCancellable] = []

  init() {
    links = [permission, projects, routing].map { query in
      query.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() }
    }
    links.append(handing.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() })
  }

  /// Only a personal assistant that answers by itself needs the permission.
  static func asks(_ email: AutoEmailForm?, _ agent: ChatValue?) -> Bool {
    guard let email, !email.legacy, email.behavior == "automatic" else { return false }
    return agent?["agentKind"].text == "personal_assistant"
  }

  func load(_ session: AdminSession, _ trigger: ChatValue, asks: Bool) async {
    let sender = AutoEmailForm(trigger: trigger)?.sender ?? .null
    async let first: Void = permission.load(session, asks ? AutoEmailReplies.path(trigger.id) : nil)
    async let second: Void = projects.load(
      session, asks && sender != .null ? "/api/v1/tasks/projects" : nil)
    _ = await (first, second)
  }

  /// Who answers this mailbox now.
  func route(_ session: AdminSession, _ inbox: AutoInbox?) async {
    await routing.load(session, inbox?.handover == nil ? nil : inbox?.path)
  }

  static func inbox(_ trigger: ChatValue, _ options: ChatValue?, agent: String) -> AutoInbox? {
    guard let email = AutoEmailForm(trigger: trigger), !email.legacy, trigger["config"]["mailboxRouting"] == .null,
      let choice = email.choice(options), !trigger["agentId"].text.isEmpty
    else { return nil }
    return AutoInbox(account: choice, agentID: trigger["agentId"].text, agentName: agent, role: .watch)
  }

  func items(
    _ session: AdminSession, _ trigger: ChatValue, options: AutoQuery, agent: String, asks: Bool
  ) -> [AutoItem] {
    guard let email = AutoEmailForm(trigger: trigger) else { return [] }
    var items: [AutoItem] = []
    if let choice = email.choice(options.data) {
      items.append(.row("mailbox", choice["label"].text) { session.open(AutoEmailForm.settings(choice)) })
    }
    if email.legacy { items.append(.notice("legacy", adminText("triggers.emailReceived.legacy"))) }
    if let inbox = Self.inbox(trigger, options.data, agent: agent) {
      items += inbox.items(session, routing: routing, work: handing) { await options.reload(session) }
    }
    if asks { items += consent(session, trigger, email, options.data, agent) }
    return items
  }

  private func consent(
    _ session: AdminSession, _ trigger: ChatValue, _ email: AutoEmailForm, _ options: ChatValue?, _ agent: String
  ) -> [AutoItem] {
    let requests = permission.data?["requests"].items ?? []
    let live = requests.first { ["active", "pending"].contains($0["state"].text) }
    let current = live ?? requests.first
    let pending = live?["state"].text == "pending" ? live : nil
    let scope = live?["scope"] ?? .null
    var items: [AutoItem] = [.heading("consent", adminText("emailTriggerReplies.title"))]
    if permission.pending { return items + [.loading("consent-pending", adminText("emailTriggerReplies.loading"))] }
    if let failure = permission.failure {
      let message = session.errorMessage(failure, fallback: adminText("emailTriggerReplies.readFailed"))
      return items + (permission.state(session, message, prefix: "consent-") ?? [])
    }
    items += trouble(session)
    if let pending {
      items.append(.notice("asked", adminText("emailTriggerReplies.asked", [
        "agent": agent, "sender": pending["scope"]["senderAddress"].text
      ])))
    } else if permission.data != nil, current == nil {
      items.append(.notice("none", adminText("emailTriggerReplies.none")))
    }
    let from = Auto.filled(scope["accountAddress"].text)
      ?? email.choice(options).map { AutoEmailForm.address($0["label"].text) }
      ?? current?["scope"]["accountAddress"].text ?? ""
    let sender = Auto.filled(scope["senderAddress"].text)
      ?? email.correspondent(options).map { AutoEmailForm.address($0["label"].text) }
      ?? current?["scope"]["senderAddress"].text ?? ""
    if !from.isEmpty, !sender.isEmpty {
      items.append(.notice("scope", adminText("emailTriggerReplies.scope", [
        "agent": agent, "sender": sender, "account": from
      ])))
    }
    if let current { items += terms(current, live: live) }
    let instructions = Auto.filled(scope["instructions"].text) ?? trigger["config"]["prompt"].text
    if !instructions.isEmpty {
      items.append(.row("instructions", adminText("emailTriggerReplies.instructions"), detail: instructions))
    }
    items += decisions(session, trigger, email, current: current, pending: pending, live: live != nil)
    return items
  }

  private func trouble(_ session: AdminSession) -> [AutoItem] {
    guard let failure = error else { return [] }
    let refusal = failure as? ChatFailure
    let conflict = refusal?.code == "EMAIL_REPLY_PERMISSION_EXISTS"
    let words = (failure as? AutoFormRefusal)?.message
      ?? session.errorMessage(failure, fallback: adminText("emailTriggerReplies.failed"))
    var items: [AutoItem] = [
      .notice("consent-error", conflict ? adminText("emailTriggerReplies.conflict") : words, .danger)
    ]
    let address = refusal?.details["reviewUrl"].text ?? ""
    let pattern = "^/admin/automations/triggers/[a-f0-9-]{36}$"
    if conflict, address.range(of: pattern, options: .regularExpression) != nil {
      items.append(.button("existing", adminText("emailTriggerReplies.reviewExisting")) { session.open(address) })
    }
    return items
  }

  private func terms(_ request: ChatValue, live: ChatValue?) -> [AutoItem] {
    var items: [AutoItem] = []
    let state = request["state"].text
    let word: String?
    switch state {
    case "active": word = adminText("emailTriggerReplies.active")
    case "expired": word = adminText("emailTriggerReplies.expired")
    case "revoked": word = adminText("emailTriggerReplies.revoked")
    case "unavailable": word = adminText("emailTriggerReplies.unavailable")
    default: word = nil
    }
    if let word { items.append(.row("scope-state", adminText("emailTriggerReplies.state"), detail: word)) }
    if state == "active" {
      let ends = request["expiresAt"].text
      items.append(.row(
        "scope-expires", adminText("emailTriggerReplies.expires"),
        detail: ends.isEmpty ? AutoEmailReplies.word("forever") : Auto.stamp(ends)))
    }
    if let name = Auto.filled(live?["projectName"].text) {
      items.append(.row("scope-project", adminText("emailTriggerReplies.project"), detail: name))
    }
    return items
  }

  private func decisions(
    _ session: AdminSession, _ trigger: ChatValue, _ email: AutoEmailForm, current: ChatValue?, pending: ChatValue?,
    live: Bool
  ) -> [AutoItem] {
    var items: [AutoItem] = []
    let allowed = permission.data?["canApprove"].yes ?? false
    // Off, with a correspondent named: the owner can allow it with one press.
    let offered = permission.data != nil && !live && email.sender != .null && allowed
    if offered, !busy {
      let rows = (projects.data?.items ?? []).map { ($0.id, $0["name"].text) }
      items.append(.select(
        "project", adminText("emailTriggerReplies.project"), project,
        [("", adminText("emailTriggerReplies.noProject"))] + rows) { [weak self] in self?.project = $0 })
    }
    if allowed, pending != nil || offered, !busy {
      items.append(.select(
        "duration", adminText("emailTriggerReplies.duration"), duration,
        AutoEmailReplies.durations.map { ($0, AutoEmailReplies.word($0)) }
      ) { [weak self] in self?.duration = $0 })
    }
    let base = AutoEmailReplies.path(trigger.id) + "/"
    if let pending, allowed {
      items.append(.button(
        "approve", adminText("emailTriggerReplies.allowRequest"), primary: true, disabled: busy
      ) { [weak self] in
        guard let self else { return }
        let chosen = duration
        press(session) {
          try await session.post(base + Auto.segment(pending.id) + "/approve", ["duration": chosen])
        }
      })
    }
    if let current, ["pending", "active", "unavailable"].contains(current["state"].text) {
      items.append(.button(
        "revoke", pending == nil ? adminText("emailTriggerReplies.stop") : adminText("emailTriggerReplies.decline"),
        disabled: busy
      ) { [weak self] in
        self?.press(session) { try await session.post(base + Auto.segment(current.id) + "/revoke") }
      })
    }
    if offered {
      items.append(.button("allow", adminText("emailTriggerReplies.allow"), primary: true, disabled: busy) {
        [weak self] in
        guard let self else { return }
        let (chosen, within) = (duration, project)
        press(session) {
          try await AutoEmailReplies.allow(
            session, trigger: trigger.id, sender: email.sender, duration: chosen, project: within)
        }
      })
    }
    return items
  }

  private func press(_ session: AdminSession, _ write: @escaping @MainActor () async throws -> ChatValue) {
    guard !busy else { return }
    busy = true
    error = nil
    Task {
      do {
        _ = try await write()
      } catch {
        self.error = error
      }
      await permission.reload(session)
      busy = false
    }
  }
}
