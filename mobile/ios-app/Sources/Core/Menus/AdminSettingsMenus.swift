import Foundation

/// Admin section menu (17 permission-gated groups + workflow failure badge) and Your Settings menu.
@MainActor
public final class AdminMenuSource: MenuSource {
  public let slot = MenuSlot.admin

  private struct Facts {
    var billing: (manage: Bool, usage: Bool)?
    var organisation = false
    var teamDanger = false
    var failedRuns = 0
  }

  private struct Viewer {
    let canManageBilling: Bool
    let canReadTeamUsage: Bool
    let isAdmin: Bool
    let isOwner: Bool
    let isSuperAdmin: Bool
    let isSafeguardingReviewer: Bool
    let canManageOrganization: Bool
    let canSeeTeamDanger: Bool
    let isUoaSession: Bool
    var ownerOrAdmin: Bool { isOwner || isAdmin }
  }

  private struct NavItem {
    let path: String
    let visible: ((Viewer) -> Bool)?
  }

  private struct NavGroup {
    let id: String
    let icon: String
    let homeSearch: String
    let groupVisible: ((Viewer) -> Bool)?
    let items: [NavItem]
  }

  private static let groups: [NavGroup] = [
    NavGroup(id: "agents", icon: "person", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/admin/agents", visible: nil),
      NavItem(path: "/admin/site-agents", visible: \.ownerOrAdmin),
      NavItem(path: "/admin/agent-store", visible: nil),
    ]),
    NavGroup(id: "workflows", icon: "automations", homeSearch: "?tab=workflows", groupVisible: nil, items: [
      NavItem(path: "/admin/automations", visible: nil),
    ]),
    NavGroup(id: "computers", icon: "computer", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/admin/computers", visible: nil),
    ]),
    NavGroup(id: "finance", icon: "credits", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/admin/finance", visible: nil),
    ]),
    NavGroup(id: "billing", icon: "credits", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/admin/billing", visible: { $0.canManageBilling || $0.canReadTeamUsage }),
      NavItem(path: "/admin/usage", visible: { $0.ownerOrAdmin || $0.canManageBilling }),
    ]),
    NavGroup(id: "security", icon: "security", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/admin/security", visible: nil),
    ]),
    NavGroup(id: "connections", icon: "apps", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/admin/apps", visible: nil),
      NavItem(path: "/admin/personal/google", visible: nil),
      NavItem(path: "/admin/personal/accounts", visible: nil),
      NavItem(path: "/admin/connections", visible: \.ownerOrAdmin),
    ]),
    NavGroup(id: "preferences", icon: "settings", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/admin/personal/profile", visible: nil),
      NavItem(path: "/admin/personal/notifications", visible: nil),
      NavItem(path: "/admin/personal/status", visible: nil),
    ]),
    NavGroup(id: "appearance", icon: "appearance", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/admin/personal/appearance", visible: nil),
    ]),
    NavGroup(id: "people", icon: "users", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/admin/people", visible: { $0.isUoaSession || $0.ownerOrAdmin || $0.canManageOrganization }),
      NavItem(path: "/admin/overview", visible: { $0.ownerOrAdmin || $0.canManageOrganization }),
      NavItem(path: "/admin/teams", visible: nil),
      NavItem(path: "/admin/organisation", visible: \.canManageOrganization),
    ]),
    NavGroup(id: "enterprise", icon: "organisation", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/admin/enterprise", visible: { $0.canManageOrganization && $0.isUoaSession }),
    ]),
    NavGroup(id: "models", icon: "aiModels", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/admin/models", visible: nil),
    ]),
    NavGroup(id: "clients", icon: "channel", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/comms/accounts", visible: nil),
      NavItem(path: "/comms/saved-replies", visible: nil),
      NavItem(path: "/comms/email-tracking", visible: nil),
      NavItem(path: "/comms/crm-settings", visible: nil),
      NavItem(path: "/comms/sales-lifecycle", visible: nil),
      NavItem(path: "/comms/translation-settings", visible: nil),
    ]),
    NavGroup(id: "phoneNumbers", icon: "phone", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/admin/phone-numbers", visible: \.ownerOrAdmin),
    ]),
    NavGroup(id: "emailAddresses", icon: "mail", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/admin/email-addresses", visible: nil),
    ]),
    NavGroup(id: "advanced", icon: "sliders", homeSearch: "", groupVisible: nil, items: [
      NavItem(path: "/admin/advanced/tools", visible: { $0.ownerOrAdmin || $0.isSuperAdmin || $0.canSeeTeamDanger }),
    ]),
    NavGroup(id: "superUsers", icon: "shieldCheck", homeSearch: "", groupVisible: \.isSuperAdmin, items: [
      NavItem(path: "/admin/advanced/super-users", visible: \.isSuperAdmin),
      NavItem(path: "/admin/advanced/skills", visible: \.isSuperAdmin),
      NavItem(path: "/admin/advanced/access-rules", visible: \.isSuperAdmin),
      NavItem(path: "/admin/advanced/browsers", visible: \.isSuperAdmin),
      NavItem(path: "/admin/advanced/pricing", visible: \.isSuperAdmin),
      NavItem(path: "/admin/advanced/models", visible: \.isSuperAdmin),
      NavItem(path: "/admin/advanced/model-profiles", visible: \.isSuperAdmin),
      NavItem(path: "/admin/advanced/telemetry", visible: \.isSuperAdmin),
      NavItem(path: "/admin/advanced/announcements", visible: \.isSuperAdmin),
      NavItem(path: "/admin/advanced/health", visible: \.isSuperAdmin),
      NavItem(path: "/admin/advanced/tool-feedback", visible: \.isSuperAdmin),
      NavItem(path: "/admin/advanced/agent-templates", visible: \.isSuperAdmin),
      NavItem(path: "/admin/advanced/agent-store-review", visible: \.isSuperAdmin),
      NavItem(path: "/admin/advanced/safeguarding", visible: { $0.isSuperAdmin && $0.isSafeguardingReviewer }),
      NavItem(path: "/admin/advanced/push", visible: \.isSuperAdmin),
      NavItem(path: "/admin/advanced/debug", visible: \.isSuperAdmin),
    ]),
  ]

  public init() {}

  public func read(http: SessionHTTPClient, input: MenuBuildInput, previous: Any?) async throws -> Any {
    let prev = (previous as? Facts) ?? Facts()
    var next = prev
    var answered = 0
    var firstFailure: Error?

    async let billingReq = fetchJSON(http, "/api/v1/billing-platform/billing/capability")
    async let orgReq = fetchJSON(http, "/api/v1/identity/organizations/current")
    let teamID = input.me.teamID
    let archivePath = (input.me.providerType == "uoa" && !teamID.isEmpty)
      ? "/api/v1/identity/teams/\(ScreenBarRoutes.encodePathSegment(teamID))/archive/access" : nil
    async let dangerReq = fetchOptionalJSON(http, archivePath)
    async let runsReq = fetchTotal(http, "/api/v1/workflows/workflow-runs?status=failed&countOnly=true")

    let (billingRes, orgRes, dangerRes, runsRes) = await (billingReq, orgReq, dangerReq, runsReq)

    switch billingRes {
    case .success(let val):
      answered += 1
      next.billing = (val["canManageBilling"].yes, val["canReadTeamUsage"].yes)
    case .failure(let err):
      if isRefusal(err) { answered += 1; next.billing = nil } else { firstFailure = firstFailure ?? err }
    }

    switch orgRes {
    case .success(let val):
      answered += 1
      next.organisation = val["administration"]["status"].text == "allowed"
    case .failure(let err):
      if isRefusal(err) { answered += 1; next.organisation = false } else { firstFailure = firstFailure ?? err }
    }

    if let dangerRes {
      switch dangerRes {
      case .success(let val): answered += 1; next.teamDanger = val["visible"].yes
      case .failure(let err):
        if isRefusal(err) { answered += 1; next.teamDanger = false } else { firstFailure = firstFailure ?? err }
      }
    } else {
      next.teamDanger = false
    }

    switch runsRes {
    case .success(let total): answered += 1; next.failedRuns = total
    case .failure(let err):
      if isRefusal(err) { answered += 1; next.failedRuns = 0 } else { firstFailure = firstFailure ?? err }
    }

    if answered == 0, let firstFailure { throw firstFailure }
    return next
  }

  public func draw(data: Any?, input: MenuBuildInput) -> MenuColumnModel {
    let facts = (data as? Facts) ?? Facts()
    let viewer = Viewer(
      canManageBilling: facts.billing?.manage == true,
      canReadTeamUsage: facts.billing?.usage == true,
      isAdmin: input.me.roleIds.contains("admin"),
      isOwner: input.me.roleIds.contains("owner"),
      isSuperAdmin: input.me.superAdmin,
      isSafeguardingReviewer: input.me.superAdmin && input.me.safeguardingReviewer,
      canManageOrganization: facts.organisation,
      canSeeTeamDanger: facts.teamDanger,
      isUoaSession: input.me.providerType == "uoa"
    )
    let pathname = input.current.map(ScreenBarRoutes.normalizePathname) ?? ""
    var entries: [MenuEntryModel] = []
    for group in Self.groups {
      let visible = group.groupVisible?(viewer) ?? group.items.contains(where: { $0.visible?(viewer) ?? true })
      guard visible, let home = group.items.first(where: { $0.visible?(viewer) ?? true }) else { continue }
      let label = input.copy.nav("admin.groups.\(group.id)")
      let address = home.path + group.homeSearch
      let selected = group.items.contains(where: { itemMatches($0.path, pathname: pathname) })
      let badge: (Int, String)? = (group.id == "workflows" && facts.failedRuns > 0)
        ? (facts.failedRuns, input.copy.nav("admin.failedWorkflowRuns", ["total": String(facts.failedRuns)]))
        : nil
      entries.append(MenuWire.row(
        id: "admin-home-\(group.id)", title: label, address: address, icon: group.icon,
        badge: badge, selected: selected ? true : nil
      ))
    }
    return MenuColumnModel(id: "admin", label: input.copy.nav("admin.title"), entries: entries)
  }

  private func itemMatches(_ path: String, pathname: String) -> Bool {
    pathname == path || pathname.hasPrefix(path + "/")
      || (path == "/admin/computers"
        && (pathname == "/admin/personal/computers" || pathname.hasPrefix("/admin/personal/computers/")))
  }

  private func isRefusal(_ error: Error) -> Bool {
    guard let failure = error as? APIFailure else { return false }
    return failure.status == 403 || failure.status == 404
  }

  private func fetchOptionalJSON(_ http: SessionHTTPClient, _ path: String?) async -> Result<JSONValue, Error>? {
    guard let path else { return nil }
    return await fetchJSON(http, path)
  }

  private func fetchJSON(_ http: SessionHTTPClient, _ path: String) async -> Result<JSONValue, Error> {
    do { return .success(try await http.readData(path)) } catch { return .failure(error) }
  }

  private func fetchTotal(_ http: SessionHTTPClient, _ path: String) async -> Result<Int, Error> {
    do { return .success(try await http.readTotal(path)) } catch { return .failure(error) }
  }
}

@MainActor
public final class SettingsMenuSource: MenuSource {
  public let slot = MenuSlot.settings

  private static let rows: [(path: String, key: String, icon: String?, hideForGuest: Bool)] = [
    ("/settings/profile", "profile", "person", false),
    ("/settings/notifications", "notifications", "notifications", false),
    ("/settings/appearance", "appearance", "appearance", false),
    ("/settings/status", "status", "smile", false),
    ("/settings/google", "google", nil, true),
    ("/settings/accounts", "accounts", "connections", true),
    ("/settings/computers", "computers", "computer", true),
    ("/settings/security", "security", "security", false),
  ]

  public init() {}

  public func read(http: SessionHTTPClient, input: MenuBuildInput, previous: Any?) async throws -> Any { true }

  public func draw(data: Any?, input: MenuBuildInput) -> MenuColumnModel {
    let guest = input.me.standing == "guest"
    let pathname = input.current.map(ScreenBarRoutes.normalizePathname) ?? ""
    let entries: [MenuEntryModel] = Self.rows.compactMap { row in
      guard !(guest && row.hideForGuest) else { return nil }
      let label = input.copy.nav("yourSettings.items.\(row.key)")
      let selected = pathname == row.path || pathname.hasPrefix(row.path + "/")
      return MenuWire.row(
        id: row.path, title: label, address: row.path, icon: row.icon, selected: selected ? true : nil
      )
    }
    return MenuColumnModel(id: "settings", label: input.copy.nav("yourSettings.title"), entries: entries)
  }
}
