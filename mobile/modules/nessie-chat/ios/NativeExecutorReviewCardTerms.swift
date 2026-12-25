import Foundation

/// What one prepared Computers change does, in the reader's words. `reviewable` is false when the change is of a
/// kind this build cannot describe, or names somebody it could not load: it can then only be cancelled.
struct NativeExecutorChangeCopy {
  let title: String
  let description: String
  let action: String
  var reviewable = true
}

enum NativeExecutorTerms {
  private static let operations: [(key: String, label: String)] = [
    ("file.list", "Browse files"), ("file.read", "Read files"), ("file.write", "Edit draft copies"),
    ("command.run", "Run permitted programs"), ("browser.open", "Open an isolated browser"),
    ("browser.observe", "Read the isolated browser"), ("browser.act", "Use the isolated browser"),
    ("browser.connected.open", "Connect an approved browser tab"),
    ("browser.connected.observe", "Read the connected tab"), ("browser.connected.act", "Use the connected tab"),
    ("coding.launch", "Start a coding session"), ("coding.observe", "Check coding progress"),
    ("workspace.review", "Review draft changes"),
    ("workspace.promote", "Apply approved changes to the computer"), ("sandbox.stop", "Stop a work session"),
    ("mcp.tools", "Discover local app tools"), ("mcp.call", "Use local app tools"),
  ]

  static func operation(_ key: String) -> String {
    operations.first { $0.key == key }.map { L($0.label) } ?? key
  }

  /// The suite a whole-computer grant gives an agent: every operation of the reviewed revision, in catalogue
  /// order, without the one only a person may run.
  static func wholeSuite(_ keys: [String]) -> [String] {
    operations.map(\.key).filter { keys.contains($0) && $0 != "workspace.promote" }
  }

  static func principal(_ change: ChatValue) -> ChatValue {
    change["assignment"].isObject ? change["assignment"] : change["principal"]
  }

  static func agentID(_ change: ChatValue) -> String {
    change["agentId"].text.isEmpty ? principal(change)["agentId"].text : change["agentId"].text
  }

  static func personID(_ change: ChatValue) -> String {
    let subject = principal(change)
    guard change["kind"].text == "private_assignment", subject["principalKind"].text == "user" else { return "" }
    return subject["userId"].text
  }

  static func copy(_ change: ChatValue, agent: String?, person: String?) -> NativeExecutorChangeCopy {
    switch change["kind"].text {
    case "lifecycle": return lifecycle(change["action"].text) ?? unknown
    case "descriptor_review":
      let active = change["status"].text == "active"
      return NativeExecutorChangeCopy(
        title: L(active ? "Approve computer changes" : "Disable computer permissions"),
        description: L(active ? "These are the permissions agents will be allowed to use."
          : "Agents will no longer be able to use these permissions."),
        action: L(active ? "Approve changes" : "Disable permissions"))
    case "agent_executor_access", "agent_executor_grant", "agent_operation_grant":
      return agentGrant(change, agent: agent)
    case "private_assignment": return assignment(change, agent: agent, person: person)
    case "standing_policy": return standing(change, agent: agent)
    default: return unknown
    }
  }

  private static var unknown: NativeExecutorChangeCopy {
    NativeExecutorChangeCopy(
      title: L("Review computer change"),
      description: L("This change cannot be reviewed in this version of Nessie."), action: L("Confirm"),
      reviewable: false)
  }

  private static func lifecycle(_ action: String) -> NativeExecutorChangeCopy? {
    let states: [String: (title: String, description: String)] = [
      "pause": ("Pause computer", "Stops current work and prevents new work until you resume this computer."),
      "resume": ("Resume computer", "Allows new work on this computer. Stopped sessions will not restart."),
      "revoke": (
        "Disconnect computer",
        "Stops all work and revokes this pairing. Pair the computer again to use it. Its history stays in Nessie."),
      "remove": (
        "Delete computer",
        "Stops all work, revokes this pairing and removes it from the Computers list. Pair it again to use it. "
          + "Its history stays in Nessie."),
      "drain": (
        "Stop accepting work",
        "Stops current sessions and prevents new work. This state cannot be resumed."),
    ]
    return states[action].map {
      NativeExecutorChangeCopy(title: L($0.title), description: L($0.description), action: L($0.title))
    }
  }

  private static func agentGrant(_ change: ChatValue, agent: String?) -> NativeExecutorChangeCopy {
    let allowed = change["state"].text == "allowed"
    var description = L("The selected agent could not be loaded. Close this change and try again.")
    if let agent {
      description = String(
        format: L(allowed ? "%@ will be able to use this computer’s approved permissions."
          : "%@ will no longer be allowed to use this computer."), agent)
      let key = change["operationKey"].text
      if !key.isEmpty { description += "\n" + operation(key) }
    }
    return NativeExecutorChangeCopy(
      title: L(allowed ? "Add agent" : "Remove agent access"), description: description,
      action: L(allowed ? "Allow access" : "Remove access"), reviewable: agent != nil)
  }

  private static func assignment(_ change: ChatValue, agent: String?, person: String?) -> NativeExecutorChangeCopy {
    let subject = change["action"].text == "set" ? change["assignment"] : change["principal"]
    let name = subject["principalKind"].text == "agent" ? agent : person
    let removes = change["action"].text == "remove"
    var description = L("The selected person or agent could not be loaded. Close this change and try again.")
    if let name {
      let sentence = removes ? "%@ will lose access to this computer."
        : subject["role"].text == "admin" ? "%@ will be able to manage this computer and who can use it."
          : "%@ will be able to use this computer."
      description = String(format: L(sentence), name)
    }
    return NativeExecutorChangeCopy(
      title: L(removes ? "Remove computer access" : "Change computer access"), description: description,
      action: L(removes ? "Remove access" : "Allow access"), reviewable: name != nil)
  }

  private static func standing(_ change: ChatValue, agent: String?) -> NativeExecutorChangeCopy {
    let summary = change["summary"]
    let machines = ListFormatter.localizedString(byJoining: summary["machineLabels"].items.map(\.text))
    let trigger = summary["triggerName"].text
    let known = agent != nil && !trigger.isEmpty && !machines.isEmpty
    var description = L("The agent could not be loaded. Close this change and try again.")
    if let agent, known {
      description = String(
        format: L("%1$@ will work tickets from “%2$@” on %3$@. Anyone who can edit that board can then make "
          + "Claude run commands there as you, with your git and coding-agent login, within the limits and "
          + "instructions you were shown."), agent, trigger, machines)
    }
    return NativeExecutorChangeCopy(
      title: L("Allow standing machine access"), description: description, action: L("Allow machine access"),
      reviewable: known)
  }

  // MARK: The permissions of one reviewed revision

  struct Line: Identifiable {
    let id: Int
    let text: String
    var warning = false
  }

  /// Every term a person approves with a revision, one sentence a line, as the computer signed them.
  static func permissions(_ revision: ChatValue, keys: [String]) -> [Line] {
    var lines = keys.map { (operation($0), false) }
    lines += folders(revision, keys: keys)
    lines += localApps(revision, keys: keys)
    lines += coding(revision["codingSessions"])
    lines += programs(revision, keys: keys)
    if keys.contains("browser.open") {
      lines.append((L("Browser access is limited to sites approved on the machine."), false))
    }
    if keys.contains("coding.launch") {
      lines.append((L("Coding runs in an isolated copy. Login details stay on the machine."), false))
    }
    return lines.enumerated().map { Line(id: $0.offset, text: $0.element.0, warning: $0.element.1) }
  }

  private static func counted(_ sentence: String, _ names: [String]) -> String {
    String(format: L(sentence), String(names.count), names.joined(separator: ", "))
  }

  private static func folders(_ revision: ChatValue, keys: [String]) -> [(String, Bool)] {
    guard revision["workspaceFolders"] != .null else {
      return [(L("Folders: one folder; its name was not provided by this older computer setup."), false)]
    }
    let names = revision["workspaceFolders"].items.map(\.text)
    var lines = [(counted("Folders (%1$@): %2$@", names), false)]
    if names.count > 1, ["command.run", "coding.launch", "coding.observe"].contains(where: keys.contains) {
      lines.append((L("Running programs or coding requires selecting a single folder on the computer."), true))
    }
    return lines
  }

  private static func localApps(_ revision: ChatValue, keys: [String]) -> [(String, Bool)] {
    let proxies = keys.contains("mcp.tools") || keys.contains("mcp.call")
    guard revision["mcpServers"] != .null else {
      let none = "Local apps: none selected. Choose an app on the computer before an agent can use its tools."
      return proxies ? [(L(none), true)] : []
    }
    let names = revision["mcpServers"].items.map(\.text)
    var lines = [(counted("Local apps (%1$@): %2$@", names), false)]
    if !proxies { lines.append((L("Using their tools is not enabled."), false)) }
    return lines
  }

  private static func programs(_ revision: ChatValue, keys: [String]) -> [(String, Bool)] {
    let runs = keys.contains("command.run")
    guard revision["commandAllowlist"] != .null else {
      let none = "Permitted programs: none named. No programs can run until one is selected on the computer."
      return runs ? [(L(none), true)] : []
    }
    let names = revision["commandAllowlist"].items.map(\.text)
    var lines = [(counted("Permitted programs (%1$@): %2$@", names), false)]
    if !runs { lines.append((L("Running programs is not enabled."), false)) }
    return lines
  }

  private static func mode(_ agent: String, _ mode: String) -> String {
    if agent == "codex", mode.hasPrefix("sandbox:") { return "sandbox " + mode.dropFirst("sandbox:".count) }
    let claude = [
      "acceptEdits": "accept edits", "auto": "auto mode", "bypassPermissions": "bypasses permissions",
      "default": "its own settings on the computer", "dontAsk": "denies what is not pre-allowed",
      "manual": "manual approval", "plan": "plan mode",
    ]
    let codex = [
      "approveForMe": "approves its own requests", "bypassApprovalsAndSandbox": "no approvals and no sandbox",
      "default": "its own settings on the computer", "fullAuto": "full auto",
    ]
    return (agent == "claude" ? claude : codex)[mode].map { L($0) } ?? mode
  }

  private static func coding(_ facts: ChatValue) -> [(String, Bool)] {
    guard facts.isObject else { return [] }
    let agents = facts["agents"].items.map(\.text)
    let described = agents.filter { $0 != "terminal" }.map { agent -> String in
      let stance = facts["permissionMode"][agent].text
      var terms = [mode(agent, stance.isEmpty ? "default" : stance)]
      if agent == "claude" {
        terms.append(String(format: L("pre-allowed commands: %@"), facts["allowedToolCount"].scalarText))
      }
      return (agent == "claude" ? "Claude Code" : "Codex") + " (" + terms.joined(separator: ", ") + ")"
    }
    var lines = [(L("Coding agents on this computer:"), false)]
    if !described.isEmpty {
      lines.append((ListFormatter.localizedString(byJoining: described), false))
      let roots = ListFormatter.localizedString(byJoining: facts["rootNames"].items.map(\.text))
      lines.append((String(format: L("Folders they work in: %@"), roots), false))
    }
    if agents.contains("terminal") {
      // A terminal is not confined to the named folders, so it is stated on its own.
      let anyProgram = facts["terminalCommands"].text == "commandRules"
      lines.append((L(anyProgram
        ? "Terminal: any program this computer’s command rules permit, in any folder, with full host user authority"
        : "Terminal: one program configured on the computer, with full host user authority"), false))
    }
    let most = facts["maxLiveSessionsPerOwner"].scalarText
    if !most.isEmpty {
      let quota = "Sessions each agent may keep open at once for the person it works for: %@"
      lines.append((String(format: L(quota), most), false))
    }
    lines += merge(facts, agents: agents)
    let environment = facts["environmentNames"].items.map(\.text)
    if !environment.isEmpty {
      let names = ListFormatter.localizedString(byJoining: environment)
      lines.append((String(format: L("Given the variables %@."), names), false))
    }
    let account = "They work as this computer’s user, with its files and logins. Configuration %@…"
    lines.append((String(format: L(account), String(facts["configDigest"].text.prefix(19))), false))
    return lines
  }

  /// Whether work here can reach a merge on its own; nothing for a computer too old to say.
  private static func merge(_ facts: ChatValue, agents: [String]) -> [(String, Bool)] {
    guard facts["mergeCommands"] != .null, agents.contains("claude") else { return [] }
    let allowed = facts["mergeCommands"].items.map(\.text)
    let missing = ["git push", "gh pr create", "gh pr checks", "gh pr merge"].filter { !allowed.contains($0) }
    guard !missing.isEmpty else {
      return [(L("Claude Code may push, open, watch and merge pull requests without asking."), false)]
    }
    let names = ListFormatter.localizedString(byJoining: missing)
    return [(String(format: L("Claude Code must ask before %@, so work here stops at an open pull request."),
      names), false)]
  }
}
