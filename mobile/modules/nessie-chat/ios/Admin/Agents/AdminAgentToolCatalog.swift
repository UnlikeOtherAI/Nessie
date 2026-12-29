import Foundation

/// One tool an agent may hold, whoever offers it.
struct AdminAgentTool: Hashable {
  /// What DeepCRM says about a tool of its own.
  struct Crm: Hashable {
    let explicit: Bool
    let stale: Bool
    let instance: String
  }

  let key: String
  let label: String
  let detail: String
  /// The tool's own name, shown beside its label.
  var code = ""
  var builtIn = true
  var defaultEnabled = true
  /// Off until it is granted, where the others are on until they are refused.
  var allowMode = false
  var group = "other"
  var protected = false
  var entry = ""
  var locked = false
  var projectOnly = false
  var crm: Crm?

  /// Granted by a customer channel's own page, never here.
  static let channelGranted: Set<String> = ["clients_services", "clients_service_request", "clients_record"]

  func matches(_ search: String) -> Bool {
    [label, key, code, detail].contains { $0.localizedCaseInsensitiveContains(search) }
  }
}

/// Tools that belong together. A DeepCRM section holds parts of its own.
struct AdminAgentToolGroup: Hashable {
  let id: String
  let title: String
  var detail = ""
  var tools: [AdminAgentTool]
  var parts: [AdminAgentToolGroup]?

  func removing(_ key: String) -> AdminAgentToolGroup? {
    var kept = self
    kept.tools.removeAll { $0.key == key }
    kept.parts = parts?.compactMap { $0.removing(key) }
    return kept.tools.isEmpty ? nil : kept
  }

  func narrowed(to search: String) -> AdminAgentToolGroup? {
    var kept = self
    if let parts {
      let found = parts.compactMap { $0.narrowed(to: search) }
      kept.parts = found
      kept.tools = found.flatMap(\.tools)
    } else {
      kept.tools = tools.filter { $0.matches(search) }
    }
    return kept.tools.isEmpty ? nil : kept
  }
}

/// Which tools are on, by the agent's policy and by the ticket access that brings others with it.
enum AdminAgentToolPolicy {
  private static let inheritedReads: Set<String> = ["ticket_checklist_read", "ticket_evals_read"]
  private static let inheritedWrites: Set<String> = [
    "ticket_checklist_apply", "ticket_checklist_step_update", "ticket_evals_update", "ticket_verify_live",
    "ticket_dependencies_update",
  ]
  private static let writeGrants = [
    "ticket_create", "ticket_update", "ticket_assign", "ticket_move", "ticket_transition", "ticket_comment_add",
    "ticket_comment_update", "ticket_comment_delete", "ticket_attachment_add", "ticket_document_link_add",
    "ticket_attachment_remove", "ticket_label_create", "ticket_iteration_set", "ticket_archive_done",
    "ticket_board_create",
  ]
  private static let readGrants = [
    "ticket_list", "ticket_read", "ticket_board_read", "ticket_search", "ticket_search_remote", "ticket_people_read",
    "ticket_labels_read", "ticket_comment_list", "ticket_attachment_list", "ticket_fields_read",
  ]

  static func of(_ value: ChatValue) -> [String: Bool] {
    guard case .object(let entries) = value else { return [:] }
    return entries.compactMapValues { $0 == .null ? nil : $0.yes }
  }

  private static func inherited(_ key: String, _ policy: [String: Bool]) -> Bool? {
    if let own = policy[key] { return own }
    guard inheritedReads.contains(key) || inheritedWrites.contains(key) else { return nil }
    let grants = inheritedReads.contains(key) ? writeGrants + readGrants : writeGrants
    return grants.contains { policy[$0] == true } ? true : nil
  }

  static func isOn(_ tool: AdminAgentTool, _ policy: [String: Bool]) -> Bool {
    inherited(tool.key, policy) ?? tool.defaultEnabled
  }

  /// Comes with the ticket tools that are on, so it has no switch of its own.
  static func isIncluded(_ tool: AdminAgentTool, _ policy: [String: Bool]) -> Bool {
    guard tool.builtIn, inheritedReads.contains(tool.key) || inheritedWrites.contains(tool.key) else { return false }
    guard policy[tool.key] != false else { return false }
    var others = policy
    others[tool.key] = nil
    return inherited(tool.key, others) == true
  }

  static func canMove(_ tool: AdminAgentTool, _ policy: [String: Bool]) -> Bool {
    !tool.locked && !isIncluded(tool, policy)
  }

  /// A restored choice cannot be encoded until its tool is known.
  static func forCreation(_ catalog: AdminAgentToolCatalog?, _ state: [String: Bool]) -> [String: Bool]? {
    guard let catalog else { return state.isEmpty ? [:] : nil }
    return build(catalog.tools, state)
  }

  /// Only what differs from how a tool comes: grants, and refusals.
  static func build(_ tools: [AdminAgentTool], _ state: [String: Bool]) -> [String: Bool] {
    var policy: [String: Bool] = [:]
    for tool in tools {
      let on = state[tool.key] ?? tool.defaultEnabled
      if tool.allowMode, on { policy[tool.key] = true }
      if !tool.allowMode, !on { policy[tool.key] = false }
    }
    return policy
  }
}

/// The tools an agent's page may draw, read from the tool list, the app registry and DeepCRM.
struct AdminAgentToolCatalog {
  private(set) var tools: [AdminAgentTool] = []
  private(set) var groups: [AdminAgentToolGroup] = []
  private(set) var crmTools: [AdminAgentTool] = []
  var isAdvertising = false

  private static let order = [
    "conversation", "channels", "knowledge", "files", "spreadsheets", "tables", "web", "browser", "email-calendar",
    "agent-mailbox", "clients", "social", "newsletter", "calls", "scheduling", "todos", "projects", "agents", "apps",
    "executors", "coding-sessions", "dashboards", "workflows", "team", "connectors", "other",
  ]

  /// Where the tools of an agent that people configure come from.
  static func shared(builtIns: ChatValue, registry: ChatValue, admin: Bool) -> AdminAgentToolCatalog {
    let explicit = registry.items.filter {
      $0["builtin"].yes && $0["requiresExplicitGrant"].yes && $0["source"].text != "executor"
    }
    let entries = Dictionary(explicit.map { ($0["toolId"].text, $0.id) }, uniquingKeysWith: { first, _ in first })
    var tools: [AdminAgentTool] = builtIns.items.compactMap { row in
      guard row["builtin"] != .flag(false), row["enabled"] != .flag(false) else { return nil }
      let project = row["projectDelegatedOnly"].yes
      guard !row["personalAssistantOnly"].yes || project else { return nil }
      let guarded = row["requiresExplicitGrant"].yes
      let entry = entries[row.id]
      guard !guarded || admin && entry != nil else { return nil }
      var tool = builtIn(row)
      tool.defaultEnabled = !guarded && !project
      tool.allowMode = guarded || project
      tool.projectOnly = project
      tool.locked = AdminAgentTool.channelGranted.contains(row.id)
      tool.protected = guarded
      tool.entry = guarded ? entry ?? "" : ""
      return tool
    }
    if admin { tools += registry.items.compactMap(connector) }
    return AdminAgentToolCatalog(tools)
  }

  /// The Personal Assistant holds every tool meant for it, so its list only says so.
  static func personal(builtIns: ChatValue, todos: Bool) -> AdminAgentToolCatalog {
    AdminAgentToolCatalog(
      builtIns.items.filter { $0["heldByPersonalAssistant"].yes && $0["enabled"] != .flag(false) }.map { row in
        var tool = builtIn(row)
        tool.defaultEnabled = todos || row["category"].text != "todos"
        return tool
      })
  }

  private init(_ tools: [AdminAgentTool]) {
    self.tools = tools
    let sorted = Dictionary(grouping: tools, by: \.group)
    groups = Self.order.compactMap { id in
      guard let own = sorted[id] else { return nil }
      return AdminAgentToolGroup(
        id: id, title: adminText("agents.overhaul.toolCategories." + id + ".label"),
        detail: adminText("agents.overhaul.toolCategories." + id + ".description"),
        tools: own.sorted { $0.label.localizedCompare($1.label) == .orderedAscending })
    }
  }

  private static func builtIn(_ row: ChatValue) -> AdminAgentTool {
    let category = row["category"].text
    var tool = AdminAgentTool(key: row.id, label: row["label"].text, detail: row["description"].text, code: row.id)
    tool.group = order.dropLast(2).contains(category) ? category : "other"
    return tool
  }

  private static func connector(_ row: ChatValue) -> AdminAgentTool? {
    guard !row["builtin"].yes, row["enabled"].yes, row["status"].text == "active" else { return nil }
    guard row["managedProductSlug"].text != "deep-crm" else { return nil }
    let scope = row["scopeKey"].text.split(separator: ":", omittingEmptySubsequences: false)
    // A person's own app reaches only that person's runs, so its grant is not asked for here.
    let personal = scope.count > 2 && scope[2] == "user"
    guard !row["requiresExplicitGrant"].yes || personal else { return nil }
    return AdminAgentTool(
      key: row.id, label: row["label"].text, detail: row["description"].text, builtIn: false, group: "connectors")
  }

  /// Puts DeepCRM's own sections before the connected apps.
  mutating func add(crm answer: ChatValue) {
    let teams = answer["teams"].items
    let mayGrant = answer["viewerCanGrant"].yes
    let sections = teams.map { team -> AdminAgentToolGroup in
      let title = teams.count == 1 ? "DeepCRM" : "DeepCRM · " + team["teamName"].text
      let id = "deep-crm-" + team["teamId"].text
      let parts = team["groups"].items.sorted { $0["order"].count < $1["order"].count }.map { group in
        AdminAgentToolGroup(
          id: id + "-" + group.id, title: group["label"].text,
          tools: group["tools"].items.map { Self.crm($0, instance: team["instanceId"].text, mayGrant: mayGrant) })
      }
      return AdminAgentToolGroup(
        id: id, title: title, detail: adminText("agents.deepCrm.sectionDescription"),
        tools: parts.flatMap(\.tools), parts: parts)
    }
    crmTools = sections.flatMap(\.tools)
    let place = groups.firstIndex { ["connectors", "other"].contains($0.id) } ?? groups.count
    groups.insert(contentsOf: sections, at: place)
  }

  private static func crm(_ row: ChatValue, instance: String, mayGrant: Bool) -> AdminAgentTool {
    let explicit = row["access"].text == "explicit"
    let entry = row["registryEntryId"].text
    return AdminAgentTool(
      key: entry, label: row["name"].text, detail: row["description"].text, code: row["exposedName"].text,
      builtIn: false, defaultEnabled: row["enabled"].yes, allowMode: explicit, entry: entry,
      locked: explicit && !mayGrant,
      crm: AdminAgentTool.Crm(explicit: explicit, stale: row["stale"].yes, instance: instance))
  }

  /// The hired advertising agent holds AdGoes operations in place of the connected apps.
  mutating func becomeAdvertising() {
    isAdvertising = true
    let operations = AdminAgentAdvertising.operations
    tools = tools.filter(\.builtIn) + operations
    groups = groups.filter { $0.tools.contains(where: \.builtIn) }
    groups.append(AdminAgentToolGroup(id: "adgoes", title: "AdGoes.live", tools: operations))
  }

  var ordinary: [AdminAgentTool] {
    tools.filter { !$0.protected } + crmTools.filter { $0.crm?.explicit == false }
  }

  /// A saved policy bit can outlive the grant. DeepCRM rows start at their live defaultEnabled verdict.
  func openingPolicy(_ policy: [String: Bool]) -> [String: Bool] {
    var result = policy
    for tool in crmTools { result[tool.key] = nil }
    return result
  }

  mutating func retireCrmTool(_ key: String) {
    crmTools.removeAll { $0.key == key }
    groups = groups.compactMap { $0.removing(key) }
  }

  /// Resolve a complete selection only after the visible catalogue arrives. Never offer a protected grant.
  func review(
    selection: Set<String>?, toggles: [String: Bool], current: [String: Bool]
  ) -> [String: Bool] {
    let offered = ordinary.filter { !AdminAgentAdvertising.names.contains($0.key) }
    if let selection, !selection.isSubset(of: Set(offered.map(\.key))) { return [:] }
    var changes: [String: Bool] = [:]
    for tool in offered where AdminAgentToolPolicy.canMove(tool, current) {
      guard let on = toggles[tool.key] ?? selection?.contains(tool.key) else { continue }
      if on != AdminAgentToolPolicy.isOn(tool, current) { changes[tool.key] = on }
    }
    return changes
  }
}

/// The operations of AdGoes.live a hired advertising agent may be given.
enum AdminAgentAdvertising {
  private static let reads = [
    "workspace_get", "projects_list", "provider_capabilities", "draft_geography", "project_get", "campaigns_list",
    "campaign_get", "settings_get", "budget_history", "ads_list", "ad_get", "targeting_get", "launch_readiness",
    "report_performance", "platform_accounts_list", "deployment_get", "ad_performance", "budget_ledger",
    "budget_export", "audit_decisions_list", "audit_decision_get", "alerts_list", "replacement_targeting_get",
    "provider_options", "deployment_market_check", "deployment_budget_terms", "assets_list", "asset_get",
    "team_alerts_list", "team_audit_decisions_list", "team_audit_decision_get",
  ]
  private static let writes = [
    "project_create", "team_alert_acknowledge", "project_update", "campaign_create", "campaign_update",
    "campaign_details_update", "campaign_copy_update", "settings_update", "ad_create", "creative_update",
    "targeting_set", "targeting_approve", "ad_review", "platform_account_connect", "platform_account_disconnect",
    "deploy_paused_ad", "deployment_refresh", "deployment_set_status", "deployment_update_budget",
    "alert_acknowledge", "replacement_create", "replacement_targeting_set", "replacement_targeting_approve",
    "asset_upload_begin",
  ]

  static let names = Set((reads + writes).map { "adgoes_" + $0 })

  static var operations: [AdminAgentTool] {
    reads.map { operation($0, adminText("recruits.advertising.read")) }
      + writes.map { operation($0, adminText("recruits.advertising.writeApproval")) }
  }

  private static func operation(_ name: String, _ detail: String) -> AdminAgentTool {
    let key = "adgoes_" + name
    return AdminAgentTool(
      key: key, label: adminText("recruits.advertising.operations." + key), detail: detail, code: key,
      builtIn: false, group: "adgoes")
  }
}
