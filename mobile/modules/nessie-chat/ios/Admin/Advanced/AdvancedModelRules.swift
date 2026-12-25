import SwiftUI

/// Where models run, who may choose a level, and what a change moves: the rules of Admin › AI models.
enum AdvancedModelRules {
  static let places = ["global", "us", "eu"]
  static let tiers = ["low", "medium", "high", "xhigh", "max", "ultra"]
  static let access = ["everyone", "admins", "no_one"]

  static func placeName(_ place: String) -> String { adminText("modelTiers.residency." + place + ".name") }
  static func placeAbout(_ place: String) -> String { adminText("modelTiers.residency." + place + ".description") }
  static func tierName(_ tier: String) -> String { adminText("modelTiers.tiers." + tier + ".name") }
  static func tierAbout(_ tier: String) -> String { adminText("modelTiers.tiers." + tier + ".description") }

  static func accessName(_ value: String) -> String {
    switch value {
    case "admins": return adminText("aiModels.levels.access.admins")
    case "no_one": return adminText("aiModels.levels.access.none")
    case "follow": return adminText("aiModels.levels.access.follow")
    default: return adminText("aiModels.levels.access.everyone")
    }
  }

  static func rank(_ value: String) -> Int { access.firstIndex(of: value) ?? 0 }

  /// The level itself, else the nearest one below it, else the lowest offered.
  static func answering(_ ladder: [ChatValue], for tier: String) -> ChatValue? {
    let wanted = tiers.firstIndex(of: tier) ?? 0
    let sorted = ladder.sorted { order($0) < order($1) }
    return sorted.last { order($0) <= wanted } ?? sorted.first
  }

  private static func order(_ offer: ChatValue) -> Int { tiers.firstIndex(of: offer["tier"].text) ?? 0 }

  static func estimate(_ offer: ChatValue, credits: Double?) -> String? {
    guard let credits else { return nil }
    let replies = offer["estimate"]["replies"].advancedNumber
    let tasks = offer["estimate"]["tasks"].advancedNumber
    guard replies != nil || tasks != nil else { return nil }
    let replyWords = replies.map {
      AdvancedCopy.adminCount(
        "agentSetup.capability.estimate.replyCount", Int($0), ["formatted": AdvancedCopy.number($0)])
    }
    let taskWords = tasks.map {
      AdvancedCopy.adminCount(
        "agentSetup.capability.estimate.taskCount", Int($0), ["formatted": AdvancedCopy.number($0)])
    }
    let values = ["credits": AdvancedCopy.number(credits), "replies": replyWords ?? "", "tasks": taskWords ?? ""]
    if replies == nil { return adminText("agentSetup.capability.estimate.tasks", values) }
    if tasks == nil { return adminText("agentSetup.capability.estimate.replies", values) }
    return adminText("agentSetup.capability.estimate.both", values)
  }

  static func priceTag(_ place: String, percent: Int, available: Bool) -> String {
    if !available { return adminText("modelTiers.residency.price.unavailable") }
    return percent > 0
      ? adminText("modelTiers.residency.price.surcharge", ["percent": String(percent)])
      : adminText("modelTiers.residency.price.standard")
  }

  static func inForce(_ place: String, percent: Int, team: String) -> String {
    place == "global"
      ? adminText("aiModels.residency.inForceAnywhere", ["team": team])
      : adminText("aiModels.residency.inForceRegion", [
        "description": placeAbout(place), "percent": String(percent), "residency": placeName(place), "team": team
      ])
  }

  static func decidedBy(_ source: String, team: String) -> String {
    switch source {
    case "organisation_required": return adminText("aiModels.residency.decidedBy.required")
    case "organisation_default": return adminText("aiModels.residency.decidedBy.default", ["team": team])
    default: return adminText("aiModels.residency.decidedBy.team", ["team": team])
    }
  }
}

struct AdvancedAccessChange {
  let level: String
  /// Nothing sends the team back to following the organisation.
  let access: String?
  let tier: String
}

/// A question before a change that moves somebody: what it does, and the button that repeats it.
struct AdvancedConfirmCopy {
  let title: String
  let lines: [String]
  let action: String
}

/// The residency settings of `GET /api/v1/inference/residency`, read through their rules.
struct AdvancedResidency {
  let raw: ChatValue
  private typealias Rules = AdvancedModelRules

  var organisation: ChatValue { raw["organisation"] }
  var team: ChatValue? { raw["team"].advancedIsNull ? nil : raw["team"] }
  var editsOrganisation: Bool { raw["canEdit"]["organisation"].yes }
  var editsTeam: Bool { raw["canEdit"]["team"].yes }
  var required: Bool { organisation["required"].yes }
  var organisationPlace: String { organisation["value"].text }
  var placeInForce: String { team?["effective"].text ?? organisationPlace }
  var teamChoice: String { team?["value"].text.advancedFilled ?? "follow" }

  func ladder(_ place: String) -> [ChatValue] { raw["ladders"][place].items }
  func available(_ place: String) -> Bool { !ladder(place).isEmpty }
  func surcharge(_ place: String) -> Int {
    raw["surchargePercent"][place].advancedNumber.map { Int($0) } ?? (place == "global" ? 0 : 10)
  }
  var regionPercent: Int { Rules.places.map(surcharge).max() ?? 0 }

  func about(_ place: String) -> String {
    var names = [String]()
    for name in ladder(place).map({ $0["displayName"].text }) where !names.contains(name) { names.append(name) }
    let models = names.isEmpty
      ? adminText("aiModels.residency.unavailable")
      : adminText("aiModels.residency.models", ["models": names.joined(separator: ", ")])
    return Rules.placeAbout(place) + " " + models
  }

  // MARK: Who may choose a level

  func organisationAccess(_ tier: String) -> String {
    organisation["levelAccess"][tier].text.advancedFilled ?? "everyone"
  }

  func teamAccessChoice(_ tier: String) -> String {
    let own = team?["levelAccess"][tier].text ?? ""
    return !own.isEmpty && Rules.rank(own) > Rules.rank(organisationAccess(tier)) ? own : "follow"
  }

  func teamAccessChoices(_ tier: String) -> [String] {
    ["follow"] + Rules.access.filter { Rules.rank($0) > Rules.rank(organisationAccess(tier)) }
  }

  /// Everyone's access to every level once a change is made.
  private func accessAfter(_ change: AdvancedAccessChange, organisationOnly: Bool) -> [String: String] {
    var result = [String: String]()
    for tier in Rules.tiers {
      var chosen = organisationAccess(tier)
      if change.level == "organisation", change.tier == tier, let access = change.access { chosen = access }
      if !organisationOnly, !required, let team {
        var own = team["levelAccess"][tier].text
        if change.level == "team", change.tier == tier { own = change.access ?? "" }
        if !own.isEmpty, Rules.rank(own) > Rules.rank(chosen) { chosen = own }
      }
      result[tier] = chosen
    }
    return result
  }

  func leavesNoLevel(_ change: AdvancedAccessChange) -> Bool {
    accessAfter(change, organisationOnly: change.level == "organisation").values.allSatisfy { $0 == "no_one" }
  }

  private func agentsMoved(_ change: AdvancedAccessChange) -> Int {
    change.level == "organisation"
      ? raw["impact"]["agentsOnLevel"][change.tier].count : raw["teamAgentsOnLevel"][change.tier].count
  }

  /// The question before a level closes under agents that run on it.
  func confirm(_ change: AdvancedAccessChange, team teamName: String) -> AdvancedConfirmCopy? {
    let organisationNow = organisationAccess(change.tier)
    let own = team?["effectiveLevelAccess"][change.tier].text.advancedFilled ?? "everyone"
    let before = change.level == "organisation" ? organisationNow : own
    var after = change.access
    if change.level == "team", let access = change.access {
      after = Rules.rank(access) >= Rules.rank(organisationNow) ? access : organisationNow
    }
    let moved = agentsMoved(change)
    guard after == "no_one", before != "no_one", moved > 0 else { return nil }
    let level = Rules.tierName(change.tier)
    let open = accessAfter(change, organisationOnly: change.level == "organisation" && team == nil)
    let rest = ladder(placeInForce).filter { $0["tier"].text != change.tier && open[$0["tier"].text] != "no_one" }
    let fallback = Rules.answering(rest, for: change.tier).map { Rules.tierName($0["tier"].text) } ?? ""
    return AdvancedConfirmCopy(
      title: change.level == "team"
        ? adminText("aiModels.levels.access.stop.titleTeam", ["level": level, "team": teamName])
        : adminText("aiModels.levels.access.stop.title", ["level": level]),
      lines: [
        AdvancedCopy.adminCount(
          "aiModels.levels.access.stop.agents", moved, ["fallback": fallback, "level": level]),
        adminText("aiModels.levels.access.stop.keeps", ["level": level]),
        adminText("aiModels.levels.access.stop.picker", ["level": level])
      ],
      action: adminText("aiModels.levels.access.stop.action", ["level": level]))
  }

  // MARK: Where models run

  private func levelLines(from: String, to place: String) -> [String] {
    let name = Rules.placeName(place)
    return Rules.tiers.compactMap { tier in
      guard let before = ladder(from).first(where: { $0["tier"].text == tier }) else { return nil }
      let level = Rules.tierName(tier)
      guard let after = ladder(place).first(where: { $0["tier"].text == tier }) else {
        return Rules.answering(ladder(place), for: tier).map {
          adminText("aiModels.residency.confirm.levelGone", [
            "fallback": Rules.tierName($0["tier"].text), "level": level, "residency": name
          ])
        }
      }
      if after["displayName"] == before["displayName"] { return nil }
      return adminText("aiModels.residency.confirm.levelModel", [
        "level": level, "model": after["displayName"].text, "previous": before["displayName"].text, "residency": name
      ])
    }
  }

  private func organisationCost(from: String, to place: String) -> String? {
    if from == place { return nil }
    let values = ["percent": String(regionPercent)]
    if from == "global" { return adminText("aiModels.residency.confirm.cost.added", values) }
    if place == "global" { return adminText("aiModels.residency.confirm.cost.removed", values) }
    return adminText("aiModels.residency.confirm.cost.same", values)
  }

  func confirmOrganisation(_ place: String) -> AdvancedConfirmCopy {
    let from = organisationPlace
    let name = ["residency": Rules.placeName(place)]
    var lines = [String]()
    switch (from, place) {
    case (_, "us"): lines.append(adminText("aiModels.residency.confirm.where.us"))
    case (_, "eu"): lines.append(adminText("aiModels.residency.confirm.where.eu"))
    case ("us", _): lines.append(adminText("aiModels.residency.confirm.where.global.fromUs"))
    case ("eu", _): lines.append(adminText("aiModels.residency.confirm.where.global.fromEu"))
    default: break
    }
    lines.append(
      required
        ? adminText("aiModels.residency.confirm.teams.required", name)
        : adminText("aiModels.residency.confirm.teams.default"))
    if let cost = organisationCost(from: from, to: place) { lines.append(cost) }
    lines += levelLines(from: from, to: place)
    lines.append(adminText("aiModels.residency.confirm.when"))
    lines.append(adminText("aiModels.residency.confirm.ownModels"))
    return AdvancedConfirmCopy(
      title: adminText("aiModels.residency.confirm.title", name), lines: lines,
      action: adminText("aiModels.residency.confirm.action", name))
  }

  func confirmTeam(_ choice: String, team teamName: String) -> AdvancedConfirmCopy {
    let from = placeInForce
    let follow = choice == "follow"
    let place = follow ? organisationPlace : choice
    let values = ["residency": Rules.placeName(place), "team": teamName, "percent": String(regionPercent)]
    var lines = [adminText("aiModels.residency.confirm.team.where." + place, values)]
    if follow { lines.append(adminText("aiModels.residency.confirm.team.follows", values)) }
    if from != place {
      if from == "global" {
        lines.append(adminText("aiModels.residency.confirm.team.cost.added", values))
      } else if place == "global" {
        lines.append(adminText("aiModels.residency.confirm.team.cost.removed", values))
      } else {
        lines.append(adminText("aiModels.residency.confirm.cost.same", values))
      }
      lines += levelLines(from: from, to: place)
    }
    lines.append(adminText("aiModels.residency.confirm.when"))
    lines.append(adminText("aiModels.residency.confirm.team.only", values))
    lines.append(adminText("aiModels.residency.confirm.ownModels"))
    return AdvancedConfirmCopy(
      title: follow
        ? adminText("aiModels.residency.confirm.team.titleFollow", values)
        : adminText("aiModels.residency.confirm.team.title", values),
      lines: lines,
      action: follow
        ? adminText("aiModels.residency.confirm.team.actionFollow")
        : adminText("aiModels.residency.confirm.team.action", values))
  }

  /// Requiring or releasing asks first only when it moves somebody.
  func confirmRequired(_ next: Bool) -> AdvancedConfirmCopy? {
    let impact = raw["impact"]
    let elsewhere = impact["teamsElsewhere"].count
    let stricter = impact["teamsStricterLevels"].count
    let own = impact["teamsWithOwnPlace"].count
    guard !impact.advancedIsNull, stricter + (next ? elsewhere : own) > 0 else { return nil }
    var lines = [String]()
    let closing = [adminText("aiModels.residency.confirm.when"), adminText("aiModels.residency.confirm.ownModels")]
    if next {
      let name = ["residency": Rules.placeName(organisationPlace)]
      if elsewhere > 0 {
        lines.append(AdvancedCopy.adminCount("aiModels.residency.confirm.require.teams", elsewhere, name))
      }
      if stricter > 0 { lines.append(AdvancedCopy.adminCount("aiModels.residency.confirm.require.levels", stricter)) }
      lines.append(adminText("aiModels.residency.confirm.require.noChoice"))
      if elsewhere > 0 {
        let percent = ["percent": String(regionPercent)]
        lines.append(
          organisationPlace == "global"
            ? adminText("aiModels.residency.confirm.require.cost.removed", percent)
            : adminText("aiModels.residency.confirm.require.cost.added", percent))
      }
      return AdvancedConfirmCopy(
        title: adminText("aiModels.residency.confirm.require.title"), lines: lines + closing,
        action: adminText("aiModels.residency.confirm.require.action"))
    }
    if own > 0 { lines.append(AdvancedCopy.adminCount("aiModels.residency.confirm.release.teams", own)) }
    if stricter > 0 { lines.append(adminText("aiModels.residency.confirm.release.levels")) }
    lines.append(adminText("aiModels.residency.confirm.release.rest"))
    return AdvancedConfirmCopy(
      title: adminText("aiModels.residency.confirm.release.title"), lines: lines + closing,
      action: adminText("aiModels.residency.confirm.release.action"))
  }
}
