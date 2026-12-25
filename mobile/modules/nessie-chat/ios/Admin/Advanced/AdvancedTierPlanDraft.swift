import Foundation

/// One level of one place as it is being edited.
struct AdvancedTierDraft: Equatable {
  static let efforts = ["none", "low", "medium", "high", "xhigh", "max"]
  var provider = ""
  var model = ""
  var effort = "medium"
  var deep: String?

  var offered: Bool { !model.isEmpty }
  var pair: String { provider + "\n" + model }

  static func deepChoices(above effort: String) -> [String] {
    Array(efforts.dropFirst((efforts.firstIndex(of: effort) ?? 0) + 1))
  }

  func with(standard next: String) -> Self {
    var changed = self
    changed.effort = next
    let choices = Self.deepChoices(above: next)
    if let deep, !choices.contains(deep) { changed.deep = choices.first }
    return changed
  }
}

/// The whole plan as it is being edited. Numbers stay as typed until they are whole and in range.
struct AdvancedPlanDraft: Equatable {
  enum Problem { case rate, reference }

  var ladders = [String: [AdvancedTierDraft]]()
  var referenceCredits = ""
  var creditsPerUsd = ""

  init(plan: ChatValue) {
    referenceCredits = plan["referenceCredits"].advancedNumber.map { String(Int($0)) } ?? ""
    creditsPerUsd = plan["creditsPerUsd"].advancedNumber.map { String(Int($0)) } ?? ""
    for place in AdvancedModelRules.places {
      let saved = plan["ladders"][place].items
      ladders[place] = AdvancedModelRules.tiers.map { tier in
        guard let level = saved.first(where: { $0["tier"].text == tier }) else { return AdvancedTierDraft() }
        return AdvancedTierDraft(
          provider: level["provider"].text, model: level["model"].text, effort: level["effort"].text,
          deep: level["deepEffort"].text.advancedFilled)
      }
    }
  }

  private static func whole(_ typed: String, in range: ClosedRange<Int>) -> Int? {
    let digits = typed.advancedTrimmed
    guard (1...8).contains(digits.count), digits.allSatisfy({ "0123456789".contains($0) }),
          let value = Int(digits), range.contains(value) else { return nil }
    return value
  }

  private var reference: Int? { Self.whole(referenceCredits, in: 100...10_000_000) }
  private var rate: Int? { Self.whole(creditsPerUsd, in: 1...1_000_000) }

  var problem: Problem? {
    if reference == nil { return .reference }
    return !creditsPerUsd.advancedTrimmed.isEmpty && rate == nil ? .rate : nil
  }

  func level(_ place: String, _ tier: String) -> AdvancedTierDraft {
    guard let index = AdvancedModelRules.tiers.firstIndex(of: tier), let ladder = ladders[place],
          ladder.indices.contains(index) else { return AdvancedTierDraft() }
    return ladder[index]
  }

  func with(_ level: AdvancedTierDraft, place: String, tier: String) -> Self {
    var next = self
    if let index = AdvancedModelRules.tiers.firstIndex(of: tier) { next.ladders[place]?[index] = level }
    return next
  }

  func assigned(_ place: String) -> Bool { ladders[place]?.contains(where: \.offered) == true }

  /// Every level a model runs, in words.
  func uses(_ choice: ChatValue) -> [String] {
    let pair = choice["provider"].text + "\n" + choice["model"].text
    return AdvancedModelRules.places.flatMap { place in
      AdvancedModelRules.tiers.filter { level(place, $0).offered && level(place, $0).pair == pair }.map {
        adminText("aiModels.catalogue.use", [
          "residency": AdvancedModelRules.placeName(place), "tier": AdvancedModelRules.tierName($0)
        ])
      }
    }
  }

  var body: [String: Any] {
    var places = [String: Any]()
    for place in AdvancedModelRules.places {
      places[place] = AdvancedModelRules.tiers.compactMap { tier -> [String: Any]? in
        let level = level(place, tier)
        guard level.offered else { return nil }
        var entry: [String: Any] = [
          "effort": level.effort, "model": level.model, "provider": level.provider, "tier": tier
        ]
        if let deep = level.deep { entry["deepEffort"] = deep }
        return entry
      }
    }
    return [
      "creditsPerUsd": advancedOrNull(rate), "ladders": places, "referenceCredits": reference ?? 1000
    ]
  }
}

/// Which model services promise to stay in a region. Anywhere admits every service.
enum AdvancedHosting {
  private static let locked = [
    "openai-us": "us", "openai-eu": "eu", "anthropic-us": "us", "bedrock-eu": "eu"
  ]

  static func allowed(_ provider: String, in place: String) -> Bool {
    place == "global" || locked[provider.advancedTrimmed.lowercased()] == place
  }

  static func region(_ choice: ChatValue) -> String {
    switch choice["hostingRegion"].text {
    case "eu": return adminText("aiModels.regions.eu")
    case "us": return adminText("aiModels.regions.us")
    case "cn": return adminText("aiModels.regions.cn")
    default: return adminText("aiModels.catalogue.regionUnknown")
    }
  }

  static func name(_ choice: ChatValue) -> String {
    choice["displayName"].text + " · " + choice["providerDisplayName"].text
  }
}
