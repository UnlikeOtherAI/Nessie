import Foundation

/// A level of the organisation's models, from the cheapest to the most capable.
enum AdminAgentTier: String, CaseIterable {
  case low, medium, high, xhigh, max, ultra

  /// The provider a level is chosen under, in place of a model's own.
  static let provider = "nessie/tier"
  static let usual = AdminAgentTier.medium

  var name: String {
    switch self {
    case .low: return adminText("modelTiers.tiers.low.name")
    case .medium: return adminText("modelTiers.tiers.medium.name")
    case .high: return adminText("modelTiers.tiers.high.name")
    case .xhigh: return adminText("modelTiers.tiers.xhigh.name")
    case .max: return adminText("modelTiers.tiers.max.name")
    case .ultra: return adminText("modelTiers.tiers.ultra.name")
    }
  }

  var purpose: String {
    switch self {
    case .low: return adminText("modelTiers.tiers.low.description")
    case .medium: return adminText("modelTiers.tiers.medium.description")
    case .high: return adminText("modelTiers.tiers.high.description")
    case .xhigh: return adminText("modelTiers.tiers.xhigh.description")
    case .max: return adminText("modelTiers.tiers.max.description")
    case .ultra: return adminText("modelTiers.tiers.ultra.description")
    }
  }

  fileprivate var rank: Int { Self.allCases.firstIndex(of: self) ?? 0 }
}

/// Which model a form or an agent points at.
struct AdminAgentModelKey: Hashable {
  var model = ""
  var provider = ""
  var subscription = ""
  var host = ""
  var digest = ""

  var isEmpty: Bool { model.isEmpty && provider.isEmpty }
  var tier: AdminAgentTier? { provider == AdminAgentTier.provider ? AdminAgentTier(rawValue: model) : nil }

  /// The model an agent's own record names, or its level when it names none.
  static func of(_ agent: AdminAgentRecord) -> AdminAgentModelKey {
    if !agent.provider.isEmpty {
      return AdminAgentModelKey(
        model: agent.value["model"].text, provider: agent.provider,
        subscription: agent.value["modelSubscriptionId"].text)
    }
    let tier = AdminAgentTier(rawValue: agent.value["modelTier"].text) ?? .usual
    return AdminAgentModelKey(model: tier.rawValue, provider: AdminAgentTier.provider)
  }

  init(model: String = "", provider: String = "", subscription: String = "", host: String = "", digest: String = "") {
    self.model = model
    self.provider = provider
    self.subscription = subscription
    self.host = host
    self.digest = digest
  }

  /// A choice as the API writes one.
  init(_ value: ChatValue) {
    self.init(
      model: value["model"].text, provider: value["provider"].text,
      subscription: value["modelSubscriptionId"].text, host: value["localInferenceHostId"].text,
      digest: value["localManifestDigest"].text)
  }
}

/// One model or level a person may choose, and what it is called.
struct AdminAgentOption: Hashable {
  let key: AdminAgentModelKey
  var name: String
  var providerName: String
  var note = ""
  var account = ""
  var source = "ledger"
  var cli = ""
  var computer = ""
  var localBinding = ""
  var teamCodex = false
  /// The person's own Codex sign-in, which they may lend to a team agent of theirs.
  var ownCodex = false
  var disabled = false
  var availability = ""
  var fundingTeam = ""
  var fundingOwner = ""
  /// The model's context window, when somebody or its computer has said it.
  var context: Int?
  var contextSource = ""

  init(_ value: ChatValue) {
    key = AdminAgentModelKey(value)
    name = value["displayName"].text
    providerName = value["providerDisplayName"].text
    switch value["localRuntime"].text {
    case "nessie_computer": note = adminText("settingsConnections.localInference.runtime.computer")
    case "nessie_desktop": note = adminText("settingsConnections.localInference.runtime.desktop")
    default: note = value["description"].text
    }
    account = value["accountLabel"].text
    source = value["source"].text.isEmpty ? "ledger" : value["source"].text
    cli = value["localCliEngine"].text
    computer = value["localComputerLabel"].text
    localBinding = value["localInferenceBindingId"].text
    teamCodex = value["teamCodex"].yes
    ownCodex = value["ownCodex"].yes
    disabled = value["selectionDisabled"].yes
    availability = value["modelAvailability"].text
    fundingTeam = value["fundingTeamName"].text
    fundingOwner = value["fundingOwnerName"].text
    context = value["contextWindowTokens"] == .null ? nil : value["contextWindowTokens"].count
    contextSource = value["localContextSource"].text
  }

  init(tier: AdminAgentTier, offer: ChatValue, restricted: Bool) {
    key = AdminAgentModelKey(model: tier.rawValue, provider: AdminAgentTier.provider)
    name = tier.name
    note = tier.purpose
    providerName = restricted
      ? adminText("modelTiers.levelAccess.adminsOnly", ["level": tier.name]) : AdminAgentTiers.runsOn(offer)
    disabled = restricted
    availability = restricted ? "unavailable" : ""
  }

  var tier: AdminAgentTier? { key.tier }
  var usesComputer: Bool { source == "local" || source == "personal_plan" }
  var isRestricted: Bool { tier != nil && disabled && availability == "unavailable" }
  /// A local model whose computer did not say how much it can hold: somebody enters it.
  var needsContext: Bool { source == "local" && contextSource != "reported" && cli.isEmpty }
  var requiresContextEntry: Bool { needsContext && context == nil && !key.host.isEmpty && !key.digest.isEmpty }

  private var funding: String {
    if !fundingTeam.isEmpty, !fundingOwner.isEmpty { return "\(fundingTeam) (\(fundingOwner))" }
    return fundingOwner
  }

  /// The model with whose it is, as the chosen value says it.
  var label: String {
    if tier != nil { return name }
    if !cli.isEmpty {
      return adminText("settingsConnections.localInference.cli.option", ["engine": name, "computer": computer])
    }
    var words = name == key.model ? key.model : "\(name) (\(key.model))"
    if source == "personal_plan" { words = name }
    if source == "subscription", !fundingOwner.isEmpty { words = providerName }
    return funding.isEmpty ? words : words + " — " + funding
  }

  /// The same in a list, where the model's id has a line of its own.
  var title: String {
    if tier != nil || !cli.isEmpty { return label }
    let words = source == "subscription" && !fundingOwner.isEmpty ? providerName : name
    return funding.isEmpty ? words : words + " — " + funding
  }

  var detail: String {
    if tier != nil || source == "personal_plan" { return providerName }
    if let engine = AdminAgentCLI(rawValue: cli) {
      return adminText("settingsConnections.localInference.cli.optionSubtitle", ["vendor": engine.vendor])
    }
    let model = source == "subscription" || name != key.model ? key.model : nil
    let words = AdminAgentWords.joined([model, note, account], " — ")
    return words.isEmpty ? providerName : words
  }

  func matches(_ search: String) -> Bool {
    let haystack = [name, key.model, providerName, note, account, cli.isEmpty ? "" : computer, funding]
      .joined(separator: " ").lowercased()
    return search.lowercased().split(whereSeparator: \.isWhitespace).allSatisfy { haystack.contains($0) }
  }

  /// What the assistant is told it may choose from.
  var wire: [String: Any] {
    var value: [String: Any] = ["model": key.model, "provider": key.provider, "displayName": name]
    value["providerDisplayName"] = providerName
    if !note.isEmpty { value["description"] = note }
    return value
  }
}

/// A coding program that answers with its owner's own plan.
enum AdminAgentCLI: String {
  case claude = "claude-code"
  case codex

  var label: String { self == .claude ? "Claude Code" : "Codex" }
  var vendor: String { self == .claude ? "Anthropic" : "OpenAI" }
  var command: String { self == .claude ? "claude" : "codex" }

  func words(on computer: String) -> [String: String] {
    ["engine": label, "vendor": vendor, "command": command, "computer": computer]
  }
}

/// What the levels are set up to run on for this person, and what that means in words.
struct AdminAgentTiers {
  var offers: [ChatValue] = []
  var residency = ""
  var credits: ChatValue = .null

  init() {}
  init(_ value: ChatValue) {
    offers = value["tiers"].items
    residency = value["residency"].text
    credits = value["referenceCredits"]
  }

  static func runsOn(_ offer: ChatValue) -> String {
    offer["displayName"].text + " · " + offer["providerDisplayName"].text
  }

  private static func tier(_ offer: ChatValue) -> AdminAgentTier? { AdminAgentTier(rawValue: offer["tier"].text) }
  private static func open(_ offer: ChatValue) -> Bool { offer["selectable"] != .flag(false) }

  /// The offer a level runs on: its own, else the highest below it, else the lowest there is.
  func offer(for wanted: AdminAgentTier, among some: [ChatValue]? = nil) -> ChatValue? {
    let ranked = (some ?? offers).compactMap { offer in Self.tier(offer).map { (offer: offer, rank: $0.rank) } }
      .sorted { $0.rank < $1.rank }
    return (ranked.last { $0.rank <= wanted.rank } ?? ranked.first)?.offer
  }

  func options(keeping stored: AdminAgentTier?) -> [AdminAgentOption] {
    AdminAgentTier.allCases.compactMap { tier in
      if let own = offers.first(where: { Self.tier($0) == tier }) {
        return AdminAgentOption(tier: tier, offer: own, restricted: !Self.open(own) && tier != stored)
      }
      guard tier == stored, let other = offer(for: tier) else { return nil }
      return AdminAgentOption(tier: tier, offer: other, restricted: false)
    }
  }

  /// The level a new agent starts on.
  var preset: AdminAgentTier? {
    offer(for: .usual, among: offers.filter(Self.open)).flatMap(Self.tier)
  }

  var onlyForAdmins: Bool { !offers.isEmpty && !offers.contains(where: Self.open) }

  /// Why an agent keeps a level nobody else could choose for it now.
  func keptNotice(selected: AdminAgentTier?, stored: AdminAgentTier?) -> String? {
    guard let selected, selected == stored else { return nil }
    if let own = offers.first(where: { Self.tier($0) == selected }) {
      return Self.open(own) ? nil : adminText("modelTiers.levelAccess.keeps", ["level": selected.name])
    }
    guard let other = offer(for: selected).flatMap(Self.tier) else { return nil }
    return adminText("modelTiers.levelAccess.noLonger", ["fallback": other.name, "level": selected.name])
  }

  var residencyName: String {
    switch residency {
    case "eu": return adminText("modelTiers.residency.eu.name")
    case "us": return adminText("modelTiers.residency.us.name")
    default: return adminText("modelTiers.residency.global.name")
    }
  }

  func runsOnLine(_ offer: ChatValue) -> String {
    let model = Self.runsOn(offer)
    let processed: String
    switch residency {
    case "eu": processed = adminText("modelTiers.residency.eu.processed")
    case "us": processed = adminText("modelTiers.residency.us.processed")
    default: return adminText("modelTiers.runsOnModel", ["model": model])
    }
    return adminText("modelTiers.runsOnModelIn", ["model": model, "processed": processed])
  }

  /// How far the reference credits go on this level, when anybody can say.
  func estimate(_ offer: ChatValue) -> String? {
    let estimate = offer["estimate"]
    guard credits != .null, estimate != .null else { return nil }
    let replies = estimate["replies"] == .null ? nil : estimate["replies"].count
    let tasks = estimate["tasks"] == .null ? nil : estimate["tasks"].count
    let amount = ["credits": AdminAgentWords.number(credits)]
    let replyWords = replies.map {
      AdminAgentWords.adminCount(
        "agentSetup.capability.estimate.replyCount", $0, ["formatted": AdminAgentWords.number($0)])
    }
    let taskWords = tasks.map {
      AdminAgentWords.adminCount(
        "agentSetup.capability.estimate.taskCount", $0, ["formatted": AdminAgentWords.number($0)])
    }
    switch (replyWords, taskWords) {
    case (let replies?, let tasks?):
      let values = amount.merging(["replies": replies, "tasks": tasks]) { $1 }
      return adminText("agentSetup.capability.estimate.both", values)
    case (let replies?, nil):
      return adminText("agentSetup.capability.estimate.replies", amount.merging(["replies": replies]) { $1 })
    case (nil, let tasks?):
      return adminText("agentSetup.capability.estimate.tasks", amount.merging(["tasks": tasks]) { $1 })
    default: return nil
    }
  }
}

/// How long an agent thinks on a level.
enum AdminAgentThinking: String, CaseIterable, Hashable {
  case quick, standard, deep

  var name: String {
    switch self {
    case .quick: return adminText("agents.thinking.quick.name")
    case .standard: return adminText("agents.thinking.standard.name")
    case .deep: return adminText("agents.thinking.deep.name")
    }
  }

  static func offered(by offer: ChatValue) -> [AdminAgentThinking] {
    var all: [AdminAgentThinking] = [.standard]
    if !["none", "low"].contains(offer["effort"].text) { all.insert(.quick, at: 0) }
    if !offer["deepEffort"].text.isEmpty { all.append(.deep) }
    return all
  }

  /// What a stored choice does on a level, including why it cannot have it.
  static func hint(_ stored: AdminAgentThinking, offer: ChatValue) -> String {
    let level = ["level": (AdminAgentTier(rawValue: offer["tier"].text) ?? .usual).name]
    let offered = offered(by: offer)
    let fell = !offered.contains(stored)
    var lines: [String] = []
    if fell {
      let values = level.merging(["choice": stored.name]) { $1 }
      lines.append(adminText("agents.thinking.fellBack", values))
    }
    switch fell ? .standard : stored {
    case .quick: lines.append(adminText("agents.thinking.quick.hint"))
    case .standard: lines.append(adminText("agents.thinking.standard.hint", level))
    case .deep:
      lines.append(adminText("agents.thinking.deep.hint"))
      if offer["deepEffort"].text == "max" { lines.append(adminText("agents.thinking.deep.hintLong")) }
    }
    if !offered.contains(.quick), stored != .quick {
      lines.append(adminText("agents.thinking.quick.notOffered", level))
    }
    if !offered.contains(.deep), stored != .deep {
      lines.append(adminText("agents.thinking.deep.notOffered", level))
    }
    return lines.joined(separator: " ")
  }
}
