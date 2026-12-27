import Foundation

public struct SectionsConfig {
  public let tabs: [TabDef]
  public let barCount: Int
  public let shortcuts: [ShortcutProject]
  public let home: String
  public let denies: (String) -> Bool
  public let landing: (String) -> String
}

public struct FamilyLook: Equatable, Sendable {
  public struct Person: Equatable, Sendable {
    public let id: String
    public let name: String
    public let colour: String
  }

  public let view: String
  public let people: [Person]
}

/// Work and Family section gating, tab ordering, and Family chrome builders.
public enum NavSections {
  public static let nativeMoreTabIndex = 4
  public static let familyMoreKey = "family-more"

  private static let workOrder = ["channels", "comms", "finance", "projects", "dev", "knowledge", "admin", "search"]
  private static let alwaysAllowed: Set<String> = ["channels", "knowledge"]
  private static let billingHistory: Set<String> = ["/admin/billing/cycles", "/admin/billing/invoices"]

  public static let builtinTabs: [TabDef] = [
    TabDef(key: "channels", title: "Channels", path: "/channels", sfSymbol: "bubble.left"),
    TabDef(key: "comms", title: "Clients", path: "/comms", sfSymbol: "tray.full"),
    TabDef(key: "finance", title: "Finance", path: "/finance", sfSymbol: "dollarsign.circle"),
    TabDef(key: "projects", title: "Projects", path: "/projects", sfSymbol: "folder"),
    TabDef(key: "dev", title: "Dev", path: "/dev", sfSymbol: "terminal"),
    TabDef(key: "knowledge", title: "Docs", path: "/knowledge-base", sfSymbol: "book"),
    TabDef(key: "admin", title: "Admin", path: "/admin", sfSymbol: "gearshape"),
    TabDef(key: "search", title: "Search", path: "/search", sfSymbol: "magnifyingglass", isSearch: true),
  ]

  public static let familyTabs: [TabDef] = [
    TabDef(key: "family-home", title: "", path: "/family", sfSymbol: "house"),
    TabDef(key: "family-chat", title: "", path: "/family/chat", sfSymbol: "bubble.left"),
    TabDef(key: "family-lists", title: "", path: "/family/lists", sfSymbol: "checklist"),
    TabDef(key: "family-calendar", title: "", path: "/family/calendar", sfSymbol: "calendar"),
    TabDef(key: "family-notes", title: "", path: "/family/notes", sfSymbol: "note.text"),
    TabDef(key: "family-helpers", title: "", path: "/family/helpers", sfSymbol: "face.smiling"),
    TabDef(key: "family-safe", title: "", path: "/family/safe", sfSymbol: "lock"),
    TabDef(key: "family-parents", title: "", path: "/family/parents", sfSymbol: "person.2"),
    TabDef(key: "family-me", title: "", path: "/family/me", sfSymbol: "person"),
    TabDef(key: "family-help", title: "", path: "/family/help", sfSymbol: "questionmark.circle"),
    TabDef(key: "family-more", title: "", path: "/family/more", sfSymbol: "ellipsis"),
  ]

  public static func sectionAllowed(_ me: MeResponse, section: String) -> Bool {
    guard let allowed = me.allowedSections else { return true }
    return alwaysAllowed.contains(section) || allowed.contains(section)
  }

  public static func familyPresentation(for me: MeResponse) -> String {
    guard me.supervised else { return "grown-up" }
    if let band = me.ageBand, ["13-15", "16-17"].contains(band) { return "grown-up" }
    if let band = me.ageBand, ["under-6", "6-7"].contains(band) { return "young" }
    return "child"
  }

  public static func asksAboutSafe(_ me: MeResponse) -> Bool {
    !me.isAdminOrOwner && !me.supervised
  }

  public static func keepsSafeFrom(channels: JSONValue, projects: JSONValue) -> Bool {
    let mainChat = channels.arrayValue.first(where: { $0["systemChannelType"].text == "team_main_chat" })
    guard let homeProject = mainChat?["projectId"].stringValue, !homeProject.isEmpty else { return false }
    return projects.arrayValue.contains(where: { $0["parentProjectId"].stringValue == homeProject })
  }

  @MainActor
  public static func build(
    variant: AppConfig.Variant, me: MeResponse, copy: CopyStore, facts: NavigationFacts
  ) -> SectionsConfig {
    variant == .family ? buildFamily(me: me, copy: copy, facts: facts) : buildWork(me: me, copy: copy, facts: facts)
  }

  @MainActor
  private static func buildWork(me: MeResponse, copy: CopyStore, facts: NavigationFacts) -> SectionsConfig {
    let saved = me.navigationSectionOrder(teamID: me.teamID)
    let allowedTabs: [TabDef] = workOrder.compactMap { key in
      guard sectionAllowed(me, section: key), let base = builtinTabs.first(where: { $0.key == key }) else { return nil }
      let title = copy.nav("tabs.\(key)")
      return TabDef(
        key: base.key, title: title.isEmpty ? base.title : title, path: base.path,
        sfSymbol: base.sfSymbol, isSearch: base.isSearch
      )
    }
    let shortcuts: [ShortcutProject]
    if sectionAllowed(me, section: "projects"), let projects = facts.projects {
      shortcuts = saved.flatMap { id in
        projects.filter { "project:\($0.id)" == id && $0.archivedAt == nil }
      }
    } else {
      shortcuts = []
    }
    let shortcutTabs = shortcuts.map { project in
      TabDef(key: "project:\(project.id)", title: project.name, path: "/projects/\(project.id)", sfSymbol: "folder")
    }
    let ordered = SurfaceRegistry.orderedNavigation(
      (allowedTabs + shortcutTabs).map { ($0.key, $0) }, savedOrder: saved
    )

    let denies: (String) -> Bool = { address in
      let path = ScreenBarRoutes.normalizePathname(address)
      guard let section = SurfaceRegistry.shared.section(for: path),
            !section.hasPrefix("family-"),
            path != "/settings", !path.hasPrefix("/settings/") else { return false }
      if path == ScreenBarRoutes.peoplePage && facts.managesPeople == true { return false }
      if path.hasPrefix("/admin/automations/triggers/"),
         ScreenBarRoutes.isUUID(String(path.dropFirst("/admin/automations/triggers/".count))),
         !me.isAdminOrOwner {
        return false
      }
      return !sectionAllowed(me, section: section)
    }

    return SectionsConfig(
      tabs: ordered,
      barCount: nativeMoreTabIndex,
      shortcuts: shortcuts,
      home: "/channels",
      denies: denies,
      landing: { address in
        let section = SurfaceRegistry.shared.section(for: ScreenBarRoutes.normalizePathname(address))
        return (denies(address) || section?.hasPrefix("family-") == true) ? "/channels" : address
      }
    )
  }

  private struct FamilySectionMeta {
    let id: String
    let path: String
    let audience: String
    let supervisedShown: Bool
  }

  private static let familySections: [FamilySectionMeta] = [
    FamilySectionMeta(id: "home", path: "/family", audience: "everyone", supervisedShown: true),
    FamilySectionMeta(id: "chat", path: "/family/chat", audience: "everyone", supervisedShown: true),
    FamilySectionMeta(id: "lists", path: "/family/lists", audience: "everyone", supervisedShown: true),
    FamilySectionMeta(id: "calendar", path: "/family/calendar", audience: "everyone", supervisedShown: true),
    FamilySectionMeta(id: "notes", path: "/family/notes", audience: "everyone", supervisedShown: true),
    FamilySectionMeta(id: "helpers", path: "/family/helpers", audience: "everyone", supervisedShown: true),
    FamilySectionMeta(id: "safe", path: "/family/safe", audience: "safe", supervisedShown: false),
    FamilySectionMeta(id: "parents", path: "/family/parents", audience: "parents", supervisedShown: false),
    FamilySectionMeta(id: "me", path: "/family/me", audience: "everyone", supervisedShown: true),
    FamilySectionMeta(id: "help", path: "/family/help", audience: "everyone", supervisedShown: true),
    FamilySectionMeta(id: "setup", path: "/family/setup", audience: "everyone", supervisedShown: true),
  ]

  private static func familyVisible(_ meta: FamilySectionMeta, me: MeResponse, keepsSafe: Bool) -> Bool {
    let audienceOK = meta.audience == "everyone" || me.isAdminOrOwner || (meta.audience == "safe" && keepsSafe)
    return audienceOK && (meta.supervisedShown || !me.supervised)
  }

  @MainActor
  private static func buildFamily(me: MeResponse, copy: CopyStore, facts: NavigationFacts) -> SectionsConfig {
    let presentation = familyPresentation(for: me)
    let tabIDs: [String]
    let moreIDs: [String]
    switch presentation {
    case "young":
      tabIDs = ["home", "helpers", "chat"]; moreIDs = []
    case "child":
      tabIDs = ["home", "helpers", "chat", "lists"]; moreIDs = ["calendar", "notes", "me", "help"]
    default:
      tabIDs = ["home", "chat", "lists", "calendar"]; moreIDs = ["helpers", "notes", "safe", "parents", "me", "help"]
    }
    let keepsSafe = facts.keepsSafe == true
    let reachingSafe = facts.keepsSafe != false
    var visible: [TabDef] = (tabIDs + moreIDs).compactMap { id in
      guard id != "setup",
            let meta = familySections.first(where: { $0.id == id }),
            let tab = familyTabs.first(where: { $0.key == "family-\(id)" }),
            familyVisible(meta, me: me, keepsSafe: keepsSafe)
      else { return nil }
      return TabDef(key: tab.key, title: copy.nav("family.\(id)"), path: tab.path, sfSymbol: tab.sfSymbol)
    }
    if !moreIDs.isEmpty, let moreTab = familyTabs.first(where: { $0.key == familyMoreKey }) {
      visible.append(TabDef(
        key: moreTab.key, title: copy.nav("family.more"), path: moreTab.path, sfSymbol: moreTab.sfSymbol
      ))
    }

    let sectionAllows: (String) -> Bool = { path in
      let sorted = familySections.sorted { $0.path.count > $1.path.count }
      guard let entry = sorted.first(where: { path == $0.path || path.hasPrefix($0.path + "/") }) else { return false }
      return familyVisible(entry, me: me, keepsSafe: reachingSafe)
    }

    return SectionsConfig(
      tabs: visible,
      barCount: tabIDs.count,
      shortcuts: [],
      home: "/family",
      denies: { _ in false },
      landing: { address in
        let path = ScreenBarRoutes.normalizePathname(address)
        let query = ScreenBarRoutes.queryOf(address)
        if billingHistory.contains(path) {
          return sectionAllows("/family/parents/plan") ? address : "/family"
        }
        let target: String? = (path == "/family" || path.hasPrefix("/family/"))
          ? address
          : SurfaceRegistry.familyAddressOf(pathname: path, search: query)
        guard let target, sectionAllows(ScreenBarRoutes.normalizePathname(target)) else { return "/family" }
        return target
      }
    )
  }

  public static func familyChromeJSON(
    tabs: [TabDef],
    barCount: Int,
    selected: String,
    place: String,
    floor: CGFloat,
    shown: Bool,
    badges: [String: Int],
    family: FamilyLook?,
    userID: String,
    userName: String
  ) -> String {
    let sections = tabs.filter { $0.key != familyMoreKey }
    let stripPrefix: (String) -> String = { $0.hasPrefix("family-") ? String($0.dropFirst(7)) : $0 }
    let tabIDs = sections.prefix(barCount).map { stripPrefix($0.key) }
    let moreIDs = sections.dropFirst(barCount).map { stripPrefix($0.key) }
    var waiting: [String: Int] = [:]
    for tab in sections {
      let count = badges[tab.key] ?? 0
      if count > 0 { waiting[stripPrefix(tab.key)] = count }
    }
    var model: [String: Any] = [
      "tabs": tabIDs,
      "more": moreIDs,
      "selected": stripPrefix(selected),
      "waiting": waiting,
      "place": place,
      "floor": Double(floor),
      "shown": shown,
    ]
    if !userID.isEmpty, !userName.isEmpty {
      let person = family?.people.first(where: { $0.id == userID })
      model["reader"] = [
        "id": userID,
        "name": (person?.name.isEmpty == false ? person?.name : nil) ?? userName,
        "colour": person?.colour ?? "family",
      ]
    }
    return JSONStringify.object(["model": model])
  }

  @MainActor
  public static func defaultTabs(variant: AppConfig.Variant, copy: CopyStore) -> [TabDef] {
    if variant == .family {
      return ["home", "chat", "lists", "calendar"].compactMap { id in
        familyTabs.first(where: { $0.key == "family-\(id)" }).map {
          TabDef(key: $0.key, title: copy.nav("family.\(id)"), path: $0.path, sfSymbol: $0.sfSymbol)
        }
      }
    }
    return ["channels", "comms", "projects", "knowledge", "admin", "search"].compactMap { key in
      builtinTabs.first(where: { $0.key == key }).map {
        let label = copy.nav("tabs.\(key)")
        return TabDef(
          key: $0.key, title: label.isEmpty ? $0.title : label, path: $0.path,
          sfSymbol: $0.sfSymbol, isSearch: $0.isSearch
        )
      }
    }
  }
}
