import Foundation

/// What the template screens decide without the server, over the package as it came. Edits are made on
/// the whole package, so everything a screen does not show travels on unchanged.
enum TemplatePackage {
  static func templatePath(_ key: String) -> String {
    "/admin/advanced/agent-templates/" + adminSegment(key)
  }

  static func memberPath(_ key: String, _ member: String) -> String {
    templatePath(key) + "/agents/" + adminSegment(member)
  }

  /// A package key or an agent id from a typed name: lower-case words joined by hyphens.
  static func slug(_ name: String, taken: Set<String>, limit: Int) -> String {
    let plain = name.decomposedStringWithCompatibilityMapping.unicodeScalars.filter {
      !(0x300...0x36F).contains($0.value)
    }
    var base = ""
    for scalar in String(String.UnicodeScalarView(plain)).lowercased().unicodeScalars {
      if ("a"..."z").contains(scalar) || ("0"..."9").contains(scalar) {
        base.unicodeScalars.append(scalar)
      } else if !base.hasSuffix("-") {
        base += "-"
      }
    }
    base = String(base.drop { $0 == "-" || $0.isNumber })
    base = trimmedHyphens(String(base.prefix(limit)))
    if base.isEmpty { base = "agent" }
    if !taken.contains(base) { return base }
    for number in 2..<100 {
      let candidate = String(base.prefix(limit - String(number).count - 1)) + "-" + String(number)
      if !taken.contains(candidate) { return candidate }
    }
    return base
  }

  static func trimmedHyphens(_ value: String) -> String {
    var result = value
    while result.hasSuffix("-") { result.removeLast() }
    return result
  }

  /// The lead, then each level below it; an agent nothing reaches is still shown, last.
  static func agentsInOrder(_ package: ChatValue) -> [ChatValue] {
    let agents = package["agents"].items
    var ordered: [ChatValue] = []
    var seen: Set<String> = []
    var queue = [package["lead"].text]
    while !queue.isEmpty {
      let id = queue.removeFirst()
      guard seen.insert(id).inserted else { continue }
      if let agent = agents.first(where: { $0.id == id }) { ordered.append(agent) }
      queue += package["team"].items.filter { $0["from"].text == id }.map { $0["to"].text }
    }
    return ordered + agents.filter { !seen.contains($0.id) }
  }

  static func name(_ package: ChatValue, _ id: String) -> String {
    let found = package["agents"].items.first { $0.id == id }
    return found?["name"].text ?? id
  }

  static func links(_ package: ChatValue, to member: String) -> [ChatValue] {
    package["team"].items.filter { $0["to"].text == member }
  }

  /// Everyone not below this agent, so handing it work cannot make a loop.
  static func coordinators(_ package: ChatValue, for member: String) -> [ChatValue] {
    var below: Set<String> = [member]
    var queue = [member]
    while !queue.isEmpty {
      let id = queue.removeFirst()
      for link in package["team"].items where link["from"].text == id {
        if below.insert(link["to"].text).inserted { queue.append(link["to"].text) }
      }
    }
    return package["agents"].items.filter { !below.contains($0.id) }
  }

  /// The package with one agent written and the links that hand it work replaced; the lead has none.
  static func writing(
    _ package: ChatValue, agent: [String: Any], id: String, handedBy: [(from: String, purpose: String)]
  ) -> [String: Any] {
    var next = package.foundation as? [String: Any] ?? [:]
    var agents = package["agents"].items.map { $0.foundation }
    if let index = package["agents"].items.firstIndex(where: { $0.id == id }) {
      agents[index] = agent
    } else {
      agents.append(agent)
    }
    next["agents"] = agents
    if id != package["lead"].text {
      var team = package["team"].items.filter { $0["to"].text != id }.map { $0.foundation }
      for link in handedBy {
        team.append(["from": link.from, "purpose": link.purpose, "to": id] as [String: Any])
      }
      next["team"] = team
    }
    return next
  }

  /// The package without one agent, without its links, and without any agent only it led to.
  static func removing(_ package: ChatValue, member: String) -> [String: Any] {
    var next = package.foundation as? [String: Any] ?? [:]
    let team = package["team"].items.filter { $0["from"].text != member && $0["to"].text != member }
    var reached: Set<String> = []
    var queue = [package["lead"].text]
    while !queue.isEmpty {
      let id = queue.removeFirst()
      guard reached.insert(id).inserted else { continue }
      queue += team.filter { $0["from"].text == id }.map { $0["to"].text }
    }
    next["agents"] = package["agents"].items
      .filter { $0.id != member && reached.contains($0.id) }
      .map { $0.foundation }
    next["team"] = team
      .filter { reached.contains($0["from"].text) && reached.contains($0["to"].text) }
      .map { $0.foundation }
    return next
  }

  /// A new template: one lead agent, offered to everyone on a work team.
  static func starting(
    key: String, placement: String, name: String, role: String, summary: String, instructions: String
  ) -> [String: Any] {
    let lead = trimmedHyphens(String(key.prefix(30)))
    let agent: [String: Any] = [
      "id": lead, "instructions": StoreText.trimmed(instructions), "name": StoreText.trimmed(name),
      "personality": "", "role": StoreText.trimmed(role)
    ]
    var package: [String: Any] = [
      "agents": [agent], "format": 1, "interface": "work", "key": key, "lead": lead,
      "minimumAge": NSNull(), "offeredTo": "everyone", "placement": placement,
      "summary": StoreText.trimmed(summary), "team": [Any]()
    ]
    // A ready-made sub-agent's purpose starts as its summary; its own field is on the template's page.
    if placement == "sub_agent" { package["purpose"] = StoreText.trimmed(summary) }
    return package
  }

  /// What a refused save says: each problem the server found, else its sentence.
  static func problems(_ error: Error, _ fallback: String) -> String {
    let problems = (error as? ChatFailure)?.details["problems"].items.map(\.text) ?? []
    if !problems.isEmpty { return problems.joined(separator: "\n") }
    return StoreText.said(error, fallback)
  }

  static func stateKey(live: String, unpublished: Bool) -> String {
    if live == "none" { return "not_offered" }
    if unpublished { return "changes" }
    return live == "published" ? "published" : "shipped"
  }

  /// What stands between the working copy and Publish; nil when nothing does.
  static func publishBlock(_ detail: ChatValue) -> String? {
    if detail["revision"].count == 0 || !detail["hasUnpublishedChanges"].yes { return "nothing_to_publish" }
    let check = detail["check"]
    if check == .null { return "not_checked" }
    switch check["state"].text {
    case "pending", "checking": return "checking"
    case "clean": return nil
    case "blocked": return "check_found_problem"
    case "uncertain": return "check_unsure"
    case "oversized": return "check_too_large"
    default: return "check_could_not_finish"
    }
  }
}
