import SwiftUI

/// Saves an agent's settings by themselves: words after a short rest, everything else at once, one write at a time.
extension AdminAgentForm {
  /// Changes a setting because a person did.
  func edit(_ setting: AdminAgentSetting, resting: Bool = false, _ change: (inout AdminAgentDraft) -> Void) {
    change(&draft)
    proposed.remove(setting)
    guard agent != nil else { return }
    touched.insert(setting)
    rest?.cancel()
    guard resting else { return flush() }
    rest = Task { @MainActor [weak self] in
      try? await Task.sleep(for: .milliseconds(800))
      if !Task.isCancelled { self?.flush() }
    }
  }

  func text(_ setting: AdminAgentSetting, _ path: WritableKeyPath<AdminAgentDraft, String>) -> Binding<String> {
    Binding(
      get: { self.draft[keyPath: path] },
      set: { next in
        guard next != self.draft[keyPath: path] else { return }
        self.edit(setting, resting: true) { $0[keyPath: path] = next }
      })
  }

  func choice<Value>(
    _ setting: AdminAgentSetting, _ path: WritableKeyPath<AdminAgentDraft, Value>
  ) -> Binding<Value?> {
    Binding(
      get: { self.draft[keyPath: path] },
      set: { next in
        guard let next else { return }
        self.edit(setting) { $0[keyPath: path] = next }
      })
  }

  /// A level that cannot think the way the last one did goes back to the usual amount. `lent` only once the
  /// owner of that plan said yes to the whole team.
  func choose(_ option: AdminAgentOption, lent: Bool = false) {
    guard !option.disabled else { return }
    let offer = option.tier.flatMap { tiers?.offer(for: $0) }
    let unfit = offer.map { !AdminAgentThinking.offered(by: $0).contains(draft.thinking) } ?? false
    if unfit, agent != nil { touched.insert(.thinking) }
    edit(.model) {
      $0.model = option.key
      $0.lent = lent ? option.key : nil
      if unfit { $0.thinking = .standard }
    }
  }

  func flush() {
    rest?.cancel()
    rest = nil
    guard agent != nil, !sending else { return }
    sending = true
    Task { @MainActor in
      while await step() {}
      sending = false
      guard saving == .saved else { return }
      try? await Task.sleep(for: .seconds(2))
      if saving == .saved { saving = .idle }
    }
  }

  /// Leaving a section closes the version of the instructions that was being written in it.
  func seal() {
    sealing = true
    flush()
  }

  func retry() {
    guard canRetry else { return }
    for setting in failed where !touched.contains(setting) { restorePersonal(setting, from: refused) }
    touched.formUnion(failed)
    failed = []
    problem = nil
    saving = .idle
    flush()
  }

  /// Sends what differs. True when something went out, so there may be more by now.
  private func step() async -> Bool {
    guard let agent else { return false }
    var ready = touched
    var next = personalDraft
    if next.name.agentTrimmed.isEmpty { ready.remove(.name) }
    // Save context will choose this model again. A premature refusal hides its field.
    if ready.contains(.model), option(for: next.model)?.requiresContextEntry == true {
      ready.remove(.model)
      touched.remove(.model)
    }
    if next.model.provider == "executor/chatgpt", next.effort == AdminAgentEffort.none.rawValue {
      ready.subtract([.model, .effort])
    }
    next.name = next.name.agentTrimmed
    next.role = next.role.agentTrimmed.isEmpty ? "assistant" : next.role.agentTrimmed
    next.style = next.style.agentTrimmed
    let changed = ready.filter { $0.differs(next, stored) || $0 == .model && needsReselect }
    touched.subtract(ready)
    guard !changed.isEmpty || sealing && instructionsOpen else {
      sealing = false
      return false
    }
    saving = .saving
    problem = nil
    do {
      if changed.isEmpty {
        sealing = false
        try await session.put(AdminAgentPath.agent(agent.id), ["instructionsVersion": true])
        instructionsOpen = false
      } else if modelOnly {
        if let option = option(for: next.model) { try await fund(agent, option) }
      } else {
        try await send(changed, next, agent)
      }
      saving = .saved
      revision += 1
      return true
    } catch {
      await refuse(error, changed, next)
      return false
    }
  }

  private func send(
    _ changed: Set<AdminAgentSetting>, _ next: AdminAgentDraft, _ agent: AdminAgentRecord
  ) async throws {
    guard instructionsReadable || !changed.contains(where: \.isLongText) else {
      throw AdminAgentRefusal(words: adminText("agentPage.instructions.loadError"))
    }
    var body: [String: Any] = [:]
    for setting in changed { setting.write(next, into: &body) }
    var bound = binding
    if changed.contains(.model), let option = option(for: next.model) {
      bound = try await option.usesComputer ? prepare(option, agent, lent: next.lent == option.key) : ""
      if option.usesComputer {
        if bound != binding { body["localInferenceBindingId"] = bound }
      } else if let tier = option.tier {
        body["modelTier"] = tier.rawValue
      } else {
        let subscription = option.key.subscription
        body["model"] = option.key.model
        body["provider"] = option.key.provider
        body["modelSubscriptionId"] = subscription.isEmpty ? NSNull() as Any : subscription as Any
      }
    }
    if !body.isEmpty { try await session.put(AdminAgentPath.agent(agent.id), body) }
    for setting in changed { setting.copy(from: next, to: &stored) }
    binding = bound
    if changed.contains(.model) { needsReselect = false }
    if changed.contains(where: \.isLongText) { instructionsOpen = true }
  }

  /// Asks a computer to hold a model for this agent, and returns what the agreement is called.
  private func prepare(
    _ option: AdminAgentOption, _ agent: AdminAgentRecord, lent: Bool = false
  ) async throws -> String {
    guard !option.key.host.isEmpty, !option.key.digest.isEmpty else {
      throw AdminAgentRefusal(words: adminText("settingsConnections.localInference.binding.modelUnavailable"))
    }
    guard option.source != "local" || option.context != nil else {
      throw AdminAgentRefusal(words: adminText("settingsConnections.localInference.context.required"))
    }
    let path = "/api/v1/inference/agents/" + AdminAgentPath.part(agent.id) + "/local-inference/prepare"
    var body: [String: Any] = [
      "hostId": option.key.host, "manifestDigest": option.key.digest, "modelName": option.key.model,
    ]
    if lent { body["ownPlanForTeam"] = true }
    let answer = try await session.post(path, body)
    return answer["bindingId"].text
  }

  static func fundingPath(_ agent: AdminAgentRecord) -> String {
    AdminAgentPath.query(
      AdminAgentPath.agent(agent.id, "/model-funding"), [("teamId", agent.value["teamId"].text)])
  }

  /// The model for a person's own conversations, which leaves everybody else's alone.
  private func fund(_ agent: AdminAgentRecord, _ option: AdminAgentOption) async throws {
    guard funding != .null, !option.disabled else { return }
    let bound = try await option.usesComputer ? prepare(option, agent) : ""
    var selection: [String: Any]?
    if !option.key.subscription.isEmpty {
      selection = [
        "model": option.key.model, "provider": option.key.provider, "subscriptionId": option.key.subscription,
      ]
    } else if !bound.isEmpty {
      selection = ["model": option.key.model, "provider": option.key.provider, "localInferenceBindingId": bound]
    } else if agent.builtIn, let tier = option.tier, tier != Self.sharedTier(agent, funding) {
      selection = ["modelTier": tier.rawValue]
    }
    guard selection != nil || agent.builtIn && funding["canRevoke"].yes else { return }
    let body: [String: Any] = [
      "expectedVersion": fundingVersion.isEmpty ? NSNull() as Any : fundingVersion as Any,
      "selection": selection.map { $0 as Any } ?? NSNull() as Any,
    ]
    let saved = try await session.put(Self.fundingPath(agent), body)
    fundingVersion = saved["version"].text
    funding = saved
    stored.model = option.key
    binding = bound
    needsReselect = false
  }

  private func refuse(_ error: Error, _ changed: Set<AdminAgentSetting>, _ next: AdminAgentDraft) async {
    if error is CancellationError { return }
    failed = changed.union(touched)
    refused = personalDraft
    touched = []
    sealing = false
    for setting in failed where !setting.isLongText { restorePersonal(setting, from: stored) }
    let failure = error as? ChatFailure
    canRetry = true
    if failure?.status == 409, ["AGENT_CORE_DRAFT_PENDING", "AGENT_CORE_STALE"].contains(failure?.code) {
      canRetry = false
      staleDocuments += 1
      problem = failure?.code == "AGENT_CORE_DRAFT_PENDING"
        ? adminText("agentPage.instructions.pendingSave") : adminText("agentPage.instructions.changed")
    } else {
      problem = (error as? AdminAgentRefusal)?.words
        ?? session.errorMessage(error, fallback: adminText("agentPage.errors.saveFailed"))
    }
    if modelOnly { await reloadFunding() }
    saving = .failed
  }

  /// After a refused choice the page shows the one that really applies, and says when somebody else made it.
  private func reloadFunding() async {
    guard let agent, let next = try? await session.get(Self.fundingPath(agent)) else { return }
    let changed = next["version"].text != fundingVersion
    funding = next
    fundingVersion = next["version"].text
    binding = next["currentLocalBindingId"].text
    stored.model = Self.model(of: agent, funding: next)
    draft.model = stored.model
    guard changed else { return }
    problem = adminText("common.autosave.conflict")
    canRetry = false
  }

  /// Takes a model off a computer somebody else owns. The agent stops until it has another.
  func removeComputerModel() async throws {
    guard let agent else { return }
    try await session.put(AdminAgentPath.agent(agent.id), ["localInferenceBindingId": NSNull()])
    binding = ""
    stored.model = AdminAgentModelKey(provider: "local/ollama")
    draft.model = stored.model
    proposed.remove(.model)
    revision += 1
  }
  var removesComputerModel: Bool { teamAgent && !modelOnly && !binding.isEmpty }

  /// Takes over instructions whose waiting draft somebody has since decided about.
  func adopt(_ documents: ChatValue) {
    let waiting = Self.pending(documents)
    let resolved = pendingRoles.subtracting(waiting)
    pendingRoles = waiting
    for file in documents["coreDocuments"].items where resolved.contains(file["role"].text) {
      let identity = file["role"].text == "identity"
      let setting: AdminAgentSetting = identity ? .instructions : .style
      let words: WritableKeyPath<AdminAgentDraft, String> = identity ? \.instructions : \.style
      draft[keyPath: words] = file["markdown"].text
      setting.copy(from: draft, to: &stored)
      touched.remove(setting)
      proposed.remove(setting)
      if failed.remove(setting) != nil, failed.isEmpty {
        problem = nil
        saving = .idle
      }
    }
  }
}

/// Why something was not even sent.
struct AdminAgentRefusal: Error { let words: String }

// What the assistant may do to the form. On an existing agent it only proposes.
extension AdminAgentForm {
  /// The assistant can suggest a value while this field is still waiting for autosave.
  private var personalDraft: AdminAgentDraft {
    var value = draft
    for setting in proposed { setting.copy(from: beforeProposal, to: &value) }
    return value
  }

  private func restorePersonal(_ setting: AdminAgentSetting, from source: AdminAgentDraft) {
    if proposed.contains(setting) {
      setting.copy(from: source, to: &beforeProposal)
    } else {
      setting.copy(from: source, to: &draft)
    }
  }

  var proposal: [AdminAgentSetting] {
    AdminAgentSetting.allCases.filter { proposed.contains($0) && $0.differs(draft, beforeProposal) }
  }

  func apply() {
    touched.formUnion(proposal)
    proposed = []
    flush()
  }

  func discard() {
    draft = personalDraft
    proposed = []
  }

  private func propose(_ setting: AdminAgentSetting, _ change: (inout AdminAgentDraft) -> Void) {
    if agent != nil && !proposed.contains(setting) { setting.copy(from: draft, to: &beforeProposal) }
    change(&draft)
    if agent != nil { proposed.insert(setting) }
  }

  func take(_ tool: String, _ args: ChatValue) {
    switch tool {
    case "set_name": propose(.name) { $0.name = args["name"].text }
    case "set_role": propose(.role) { $0.role = args["role"].text }
    case "set_system_prompt": propose(.instructions) { $0.instructions = args["content"].text }
    case "set_model":
      let wanted = AdminAgentModelKey(model: args["model"].text, provider: args["provider"].text)
      guard let option = option(for: wanted), !option.disabled else { return }
      propose(.model) {
        $0.model = option.key
        $0.lent = nil
      }
    case "toggle_tool": toggle(args["toolId"].text, args["enabled"].yes)
    case "batch_toggle_tools":
      for tool in args["tools"].items { toggle(tool["toolId"].text, tool["enabled"].yes) }
    case "set_tool_selection": selectTools(args["toolIds"].items.map(\.text))
    default: break
    }
  }

  func toggle(_ key: String, _ on: Bool) {
    guard !key.isEmpty else { return }
    if agent == nil { draft.tools[key] = on } else { proposedTools[key] = on }
  }

  /// Exactly these tools. A list with a tool nobody knows is not followed at all.
  private func selectTools(_ keys: [String]) {
    if agent != nil {
      proposedTools = [:]
      pendingToolSelection = Set(keys)
      return
    }
    let known = Set((toolCatalog?.tools ?? []).map(\.key))
    guard keys.allSatisfy(known.contains) else { return }
    for key in known { draft.tools[key] = keys.contains(key) }
  }
}
