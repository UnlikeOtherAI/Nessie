import SwiftUI

/// The settings of one agent, new or existing: what they are, what may be chosen, and where the assistant writes.
@MainActor final class AdminAgentForm: ObservableObject {
  enum Saving { case idle, saving, saved, failed }
  private enum PrivateRead { case loading, ready, failed }
  struct Level {
    let option: AdminAgentOption
    let offer: ChatValue
  }

  /// A new agent somebody has begun, kept while they look at something else.
  private static var kept: [String: AdminAgentDraft] = [:]

  let session: AdminSession
  let agent: AdminAgentRecord?
  /// Everybody may choose the model their own conversations use, also of an agent they may not change.
  let modelOnly: Bool
  let instructionsReadable: Bool

  @Published var draft: AdminAgentDraft { didSet { keep() } }
  /// What the assistant changed and nobody has agreed to yet.
  @Published var proposed: Set<AdminAgentSetting> = []
  @Published var proposedTools: [String: Bool] = [:]
  @Published var pendingToolSelection: Set<String>?
  @Published var saving = Saving.idle
  @Published var problem: String?
  @Published var canRetry = true
  /// Raised when something was saved, so the page reads the agent again.
  @Published var revision = 0
  /// Raised when somebody else wrote the instructions meanwhile.
  @Published var staleDocuments = 0
  @Published var funding: ChatValue
  @Published var needsReselect = false

  @Published private(set) var tiers: AdminAgentTiers?
  @Published private(set) var tiersSettled = false
  @Published private(set) var retryingLevels = false
  @Published private(set) var retryingCatalogue = false
  @Published private(set) var catalogueSettled = false
  @Published private(set) var modelProblem: String?
  @Published private(set) var toolCatalog: AdminAgentToolCatalog?
  @Published private(set) var toolProblem: String?
  @Published private(set) var organizationModels = false
  @Published private var catalogue: [AdminAgentOption] = []
  @Published private var owned: [AdminAgentOption] = []
  @Published private var privateRead = PrivateRead.loading
  @Published var privateModelRetry = 0

  // What saving needs to remember between two writes.
  var stored: AdminAgentDraft
  var beforeProposal = AdminAgentDraft()
  var refused = AdminAgentDraft()
  var touched: Set<AdminAgentSetting> = []
  var failed: Set<AdminAgentSetting> = []
  var rest: Task<Void, Never>?
  var sending = false
  var sealing = false
  var instructionsOpen = false
  var binding: String
  var fundingVersion: String
  var pendingRoles: Set<String> = []

  /// A new agent.
  init(session: AdminSession) {
    self.session = session
    agent = nil
    modelOnly = false
    instructionsReadable = true
    funding = .null
    binding = ""
    fundingVersion = ""
    stored = AdminAgentDraft()
    draft = Self.kept[session.viewer.teamID] ?? AdminAgentDraft()
  }

  init(
    session: AdminSession, agent: AdminAgentRecord, modelOnly: Bool, funding: ChatValue, documents: ChatValue,
    instructionsReadable: Bool
  ) {
    self.session = session
    self.agent = agent
    self.modelOnly = modelOnly
    self.instructionsReadable = instructionsReadable
    self.funding = funding
    let model = modelOnly ? Self.model(of: agent, funding: funding) : .of(agent)
    let draft = AdminAgentDraft(agent, documents: documents, model: model)
    self.draft = draft
    stored = draft
    binding = modelOnly ? funding["currentLocalBindingId"].text : agent.localBinding
    fundingVersion = funding["version"].text
    pendingRoles = Self.pending(documents)
  }

  private func keep() {
    if agent == nil { Self.kept[session.viewer.teamID] = draft }
  }

  func startOver() {
    draft = AdminAgentDraft()
    problem = nil
    presetModel()
  }

  func forgetKept() { Self.kept[session.viewer.teamID] = nil }

  static func pending(_ documents: ChatValue) -> Set<String> {
    guard documents["core"]["state"].text == "draft_pending" else { return [] }
    return Set(documents["core"]["files"].items.map { $0["role"].text })
  }

  /// The model a person's own conversations with the agent use.
  static func model(of agent: AdminAgentRecord, funding: ChatValue) -> AdminAgentModelKey {
    if funding["current"] != .null { return AdminAgentModelKey(funding["current"]) }
    let own = funding["currentTier"].text
    if !own.isEmpty { return AdminAgentModelKey(model: own, provider: AdminAgentTier.provider) }
    guard agent.builtIn else { return .of(agent) }
    return AdminAgentModelKey(model: sharedTier(agent, funding).rawValue, provider: AdminAgentTier.provider)
  }

  static func sharedTier(_ agent: AdminAgentRecord, _ funding: ChatValue) -> AdminAgentTier {
    AdminAgentTier(rawValue: funding["sharedTier"].text)
      ?? AdminAgentTier(rawValue: agent.value["modelTier"].text) ?? .usual
  }
}

// What may be chosen.
extension AdminAgentForm {
  private var privateCreate: Bool { agent == nil && !draft.shared }
  var teamAgent: Bool {
    guard let agent else { return draft.shared }
    return !agent.builtIn && !agent.isPrivate
  }
  /// Whether choosing this lends the owner's own plan to the whole team, which they are asked about first.
  func lends(_ option: AdminAgentOption) -> Bool { teamAgent && option.ownCodex }
  /// Chosen while the new agent was private, then shared: that choice was no yes to the whole team.
  var awaitsLending: Bool {
    guard agent == nil, let selected else { return false }
    return lends(selected) && draft.lent != selected.key
  }
  var storedTier: AdminAgentTier? {
    guard let agent, agent.provider.isEmpty else { return nil }
    return AdminAgentTier(rawValue: agent.value["modelTier"].text)
  }
  var personalPlan: Bool { draft.model.provider == "executor/chatgpt" }
  var privateModelsFailed: Bool { privateCreate && privateRead == .failed }
  var catalogueFailure: String? { !privateCreate && catalogue.isEmpty ? modelProblem : nil }
  var modelListUnread: Bool {
    privateCreate ? privateRead != .ready : !catalogueSettled || catalogueFailure != nil
  }
  var loadingModels: Bool {
    let waiting = privateCreate ? privateRead == .loading : !catalogueSettled
    return !tiersSettled || waiting && options.isEmpty
  }
  var noTierOffered: Bool { tiersSettled && tiers?.offers.isEmpty == true }
  var selected: AdminAgentOption? { option(for: draft.model) }

  /// The level the thinking choice applies to.
  var thinkingOffer: ChatValue? {
    guard !modelOnly, let tier = selected?.tier else { return nil }
    return tiers?.offer(for: tier)
  }

  /// The levels a person may pick at a glance, with what each would run on.
  var levels: [Level] {
    guard !modelOnly, let tiers else { return [] }
    return options.compactMap { option in
      guard let tier = option.tier, !option.disabled || option.isRestricted else { return nil }
      return tiers.offer(for: tier).map { Level(option: option, offer: $0) }
    }
  }

  var options: [AdminAgentOption] {
    let levels = tiers?.options(keeping: storedTier) ?? []
    var all = catalogue + levels
    if privateCreate {
      func name(_ key: AdminAgentModelKey) -> [String] {
        [key.provider, key.model, key.host.isEmpty ? key.subscription : key.host]
      }
      let known = Set(owned.map { name($0.key) })
      all = owned + catalogue.filter { !known.contains(name($0.key)) } + levels
    }
    if modelOnly { all = funded(all) }
    guard teamAgent else { return all }
    return all.filter { option in
      if !option.key.subscription.isEmpty || ["subscription", "personal_plan"].contains(option.source) { return false }
      if !option.cli.isEmpty { return !modelOnly && (option.teamCodex || option.ownCodex) }
      return agent != nil || !option.usesComputer
    }
  }

  /// In the order they are offered: a person's own plans, their computers, the levels, and the one it has now.
  var rows: [AdminAgentOption] {
    let all = options
    func listed(_ option: AdminAgentOption) -> Bool { !option.disabled || option.isRestricted }
    let sources = ["subscription", "personal_plan", "local", "ledger"]
    return sources.flatMap { source in all.filter { $0.source == source && listed($0) } } + all.filter { !listed($0) }
  }

  private func funded(_ all: [AdminAgentOption]) -> [AdminAgentOption] {
    let personal = all.filter { ["subscription", "personal_plan"].contains($0.source) }
    guard let agent, !agent.builtIn else {
      let chosen = funding["current"] != .null || !funding["currentTier"].text.isEmpty
      let levels = all.filter { $0.tier != nil }.map { option in
        guard let agent, option.tier == Self.sharedTier(agent, funding) else { return option }
        var shared = option
        shared.disabled = chosen && !funding["canRevoke"].yes
        return shared
      }
      return personal + all.filter { $0.source == "local" } + levels
    }
    let now = AdminAgentModelKey.of(agent)
    let current = all.filter {
      !["subscription", "personal_plan"].contains($0.source) && $0.key.model == now.model
        && $0.key.provider == now.provider
    }
    return personal + current.map { option in
      var fixed = option
      fixed.disabled = true
      return fixed
    }
  }

  func option(for key: AdminAgentModelKey) -> AdminAgentOption? {
    let matches = options.filter { $0.key.model == key.model && $0.key.provider == key.provider }
    if !key.host.isEmpty {
      return matches.first { $0.key.host == key.host && (key.digest.isEmpty || $0.key.digest == key.digest) }
    }
    if !key.subscription.isEmpty { return matches.first { $0.key.subscription == key.subscription } }
    if let saved = agent?.localBinding, !saved.isEmpty, matches.contains(where: { $0.usesComputer }) {
      return matches.first { $0.localBinding == saved }
    }
    return matches.first
  }

  /// The private creation list takes precedence over the shared catalogue. Update both
  /// after the computer accepts the window, without restoring a choice the person left.
  func entered(_ key: AdminAgentModelKey, tokens: Int) {
    func updated(_ option: AdminAgentOption) -> AdminAgentOption {
      guard option.key == key, option.needsContext else { return option }
      var result = option
      result.context = tokens
      result.contextSource = "entered"
      return result
    }
    catalogue = catalogue.map(updated)
    owned = owned.map(updated)
    guard let current = selected, current.key == key, current.needsContext, !current.disabled else { return }
    needsReselect = agent != nil
    choose(current)
  }

  func loadModels() async {
    async let own: Void = loadCatalogue()
    async let levels: Void = loadTiers()
    async let organization = try? session.get("/api/v1/identity/organizations/current")
    _ = await (own, levels)
    organizationModels = await organization?["administration"]["status"].text == "allowed"
    presetModel()
    await checkComputer()
  }

  private func loadCatalogue() async {
    let path = AdminAgentPath.query("/api/v1/agents/models", [("agentId", agent?.id ?? "")])
    do {
      let answer = try await session.get(path)
      catalogue = answer.items.map(AdminAgentOption.init).filter { $0.source != "ledger" }
      modelProblem = nil
    } catch {
      if Task.isCancelled { return }
      modelProblem = Self.modelWords(error, session)
    }
    catalogueSettled = true
  }

  func retryCatalogue() async {
    guard catalogueFailure != nil, !retryingCatalogue else { return }
    retryingCatalogue = true
    defer { retryingCatalogue = false }
    await loadCatalogue()
    if !Task.isCancelled { await checkComputer() }
  }

  private func loadTiers() async {
    let path = AdminAgentPath.query("/api/v1/inference/tiers", [("agentId", agent?.id ?? "")])
    if let answer = try? await session.get(path) { tiers = AdminAgentTiers(answer) }
    if !Task.isCancelled { tiersSettled = true }
  }

  func retryLevels() async {
    guard tiers == nil, tiersSettled, !retryingLevels else { return }
    retryingLevels = true
    defer { retryingLevels = false }
    await loadTiers()
    if !Task.isCancelled { presetModel() }
  }

  /// The models only their owner may use, for an agent only its owner will see.
  func loadOwned() async {
    guard privateCreate, owned.isEmpty else { return }
    privateRead = .loading
    let answer = try? await session.get("/api/v1/agents/models?scope=private_create")
    guard !Task.isCancelled else { return }
    guard let answer else {
      privateRead = .failed
      return
    }
    owned = answer.items.map(AdminAgentOption.init).filter { $0.source != "ledger" }
    privateRead = .ready
  }

  /// The tools a new agent can be given from the start.
  func loadTools() async {
    toolProblem = nil
    let admin = session.viewer.isOwnerOrAdmin
    do {
      async let builtIns = session.get("/api/v1/integrations/tools")
      async let registry = admin ? session.get("/api/v1/integrations/mcp/tools") : ChatValue.null
      toolCatalog = AdminAgentToolCatalog.shared(
        builtIns: try await builtIns, registry: try await registry, admin: admin)
    } catch {
      if Task.isCancelled { return }
      toolProblem = session.errorMessage(error, fallback: adminText("agents.designer.tools.loadFailed"))
    }
  }

  private func presetModel() {
    guard agent == nil, draft.model.isEmpty, tiersSettled, let preset = tiers?.preset else { return }
    guard let level = rows.first(where: { $0.tier == preset && !$0.disabled }) else { return }
    draft.model = level.key
  }

  /// A model on somebody's computer can need choosing again after that computer changed.
  private func checkComputer() async {
    guard let agent, let selected, selected.usesComputer else { return }
    let reason = try? await session.get(AdminAgentPath.agent(agent.id, "/availability"))["reason"].text
    guard !Task.isCancelled, self.selected?.key == selected.key else { return }
    needsReselect =
      reason == "needs_reauthorization" || (selected.teamCodex || selected.ownCodex) && reason == "policy_denied"
  }

  private static func modelWords(_ error: Error, _ session: AdminSession) -> String {
    switch (error as? ChatFailure)?.code {
    case "LEDGER_MODEL_CATALOG_INVALID_RESPONSE": return adminText("agentPage.errors.modelsUnreadable")
    case "LEDGER_MODEL_CATALOG_REQUEST_FAILED": return adminText("agentPage.errors.modelsUnreachable")
    case "LEDGER_MODEL_CATALOG_UNCONFIGURED": return adminText("agentPage.errors.modelsUnconfigured")
    default: return session.errorMessage(error, fallback: adminText("agentPage.errors.modelsLoadFailed"))
    }
  }

  var fundingRefusal: String? {
    modelOnly && funding == .null ? adminText("settingsConnections.funding.failed") : nil
  }
}

// Making the agent.
extension AdminAgentForm {
  var waitingForTools: Bool { toolCatalog == nil && !draft.tools.isEmpty }

  var blocker: String? {
    if waitingForTools { return toolProblem ?? adminText("agents.designer.tools.loading") }
    if selected?.requiresContextEntry == true {
      return adminText("settingsConnections.localInference.context.required")
    }
    if personalPlan, draft.effort == AdminAgentEffort.none.rawValue {
      return adminText("agentPage.config.personalEffortRequired")
    }
    switch (draft.name.agentTrimmed.isEmpty, selected == nil || awaitsLending) {
    case (true, true): return adminText("agents.designer.saveBlocked.create.nameAndModel")
    case (true, false): return adminText("agents.designer.saveBlocked.create.name")
    case (false, true): return adminText("agents.designer.saveBlocked.create.model")
    default: return nil
    }
  }

  func body(picture: String) -> [String: Any]? {
    guard blocker == nil, let selected else { return nil }
    let style = draft.style.agentTrimmed
    var body: [String: Any] = [
      "name": draft.name.agentTrimmed, "effort": draft.effort, "contextStrategy": draft.context,
      "todosEnabled": draft.todos, "visibility": draft.shared ? "team" : "private",
      "role": draft.role.agentTrimmed.isEmpty ? "assistant" : draft.role.agentTrimmed,
      "speakingStyle": style.isEmpty ? NSNull() as Any : style as Any,
      "voiceName": draft.voice.isEmpty ? NSNull() as Any : draft.voice as Any,
    ]
    if !picture.isEmpty { body["avatarAttachmentId"] = picture }
    let instructions = draft.instructions.agentTrimmed
    if !instructions.isEmpty { body["systemPrompt"] = instructions }
    guard let policy = AdminAgentToolPolicy.forCreation(toolCatalog, draft.tools) else { return nil }
    if !policy.isEmpty { body["toolPolicy"] = policy }
    if selected.usesComputer {
      let lent = lends(selected) && draft.lent == selected.key
      guard privateCreate || selected.teamCodex || lent, !selected.key.host.isEmpty, !selected.key.digest.isEmpty
      else { return nil }
      var choice: [String: Any] = [
        "hostId": selected.key.host, "modelName": selected.key.model, "manifestDigest": selected.key.digest,
      ]
      if lent { choice["ownPlanForTeam"] = true }
      body["executorModelSelection"] = choice
    } else if let tier = selected.tier {
      let fits = thinkingOffer.map { AdminAgentThinking.offered(by: $0).contains(draft.thinking) } ?? false
      body["modelTier"] = tier.rawValue
      body["thinking"] = fits ? draft.thinking.wire : NSNull() as Any
    } else {
      let subscription = selected.key.subscription
      body["model"] = selected.key.model
      body["provider"] = selected.key.provider
      body["modelSubscriptionId"] = subscription.isEmpty ? NSNull() as Any : subscription as Any
    }
    return body
  }
}
