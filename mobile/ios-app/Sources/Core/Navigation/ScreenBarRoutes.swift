import Foundation

/// Pure-Swift port of `address.ts`, `presenter.ts`, `replace.ts`, `requests.ts`, and
/// `packages/screen-bar` route classification for iOS.
public enum ScreenBarRoutes {
  public static let requiredApps = "/required-apps"
  public static let peoplePage = "/admin/people"
  public static let menuRoots: Set<String> = ["/channels", "/comms", "/dev", "/admin", "/settings"]

  private static let uuidPattern = "[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}"
  private static let firstPages: [String: String] = [
    "/comms": "/comms/dashboard",
    "/admin": "/admin/agents",
    "/settings": "/settings/profile",
  ]
  private static let signInRequestFields: Set<String> = [
    "authorize", "approvalOrg", "approvalTeam", "browser", "code",
  ]

  public static func isUUID(_ value: String) -> Bool {
    matches(value, "^" + uuidPattern + "$")
  }

  public static func isRoomPath(_ path: String) -> Bool {
    matches(path, "^/channels/\(uuidPattern)(?:/threads/\(uuidPattern)(?:/replies/\(uuidPattern))?)?/?$")
  }

  public static func normalizePathname(_ address: String) -> String {
    let before = address.split(whereSeparator: { $0 == "?" || $0 == "#" }).first.map(String.init) ?? ""
    var trimmed = before
    while trimmed.count > 1 && trimmed.hasSuffix("/") { trimmed.removeLast() }
    return trimmed.isEmpty ? "/" : trimmed
  }

  public static func queryOf(_ address: String) -> String {
    let noHash = address.split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first
      .map(String.init) ?? ""
    guard let idx = noHash.firstIndex(of: "?") else { return "" }
    return String(noHash[noHash.index(after: idx)...])
  }

  public static func fragmentOf(_ address: String) -> String {
    guard let idx = address.firstIndex(of: "#") else { return "" }
    return String(address[address.index(after: idx)...])
  }

  public static func queryItems(_ query: String) -> [URLQueryItem] {
    let raw = query.hasPrefix("?") ? String(query.dropFirst()) : query
    guard !raw.isEmpty else { return [] }
    var components = URLComponents()
    components.percentEncodedQuery = raw
    return components.queryItems ?? []
  }

  public static func withQuery(_ path: String, _ items: [URLQueryItem]) -> String {
    guard !items.isEmpty else { return path }
    var components = URLComponents()
    components.queryItems = items
    let encoded = (components.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%20")
    return encoded.isEmpty ? path : "\(path)?\(encoded)"
  }

  public static func encodePathSegment(_ value: String) -> String {
    var allowed = CharacterSet.urlPathAllowed
    allowed.remove(charactersIn: "/?#&")
    return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
  }

  public static func layoutAt(_ address: String, layout: CoreLayout) -> CoreLayout {
    guard layout.clientsColumn, SurfaceRegistry.shared.section(for: normalizePathname(address)) == "comms" else {
      return layout
    }
    return layout.layoutFor(tab: "comms")
  }

  public static func isFullScreenTaskRoute(_ address: String, tablet: Bool) -> Bool {
    let path = normalizePathname(address)
    if path == "/channels/new" { return true }
    return !tablet && matches(path, "^/comms/outbox/[^/?#]+$")
  }

  public static func internalPath(_ raw: String) -> String? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.hasPrefix("/"), !trimmed.hasPrefix("//"),
          !trimmed.contains("\\"),
          !trimmed.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7f })
    else { return nil }
    return trimmed
  }

  public static func canonicalAddress(_ raw: String, layout: CoreLayout) -> String? {
    guard let internalAddr = internalPath(raw) else { return nil }
    let base = normalizePathname(internalAddr)
    let query = queryOf(internalAddr)
    let frag = fragmentOf(internalAddr)
    let address = withQuery(base, queryItems(query)) + (frag.isEmpty ? "" : "#\(frag)")
    let effective = layoutAt(address, layout: layout)
    if let redirected = applyRedirects(address: address, layout: effective) { return redirected }
    return address
  }

  private static func applyRedirects(address: String, layout: CoreLayout) -> String? {
    let path = normalizePathname(address)
    let items = queryItems(queryOf(address))
    if path == "/" { return "/channels" }
    if path == "/channels/threads" { return withQuery("/channels/inbox/threads", items) }
    if let adminFwd = forwardedAdminAddress(address) { return adminFwd }
    if let serverFwd = redirectServerFields(path: path, items: items) { return serverFwd }
    if let docFwd = redirectDocumentAddress(path: path, items: items) { return docFwd }
    if matches(path, "^/projects/[^/]+/settings$"),
       items.first(where: { $0.name == "section" })?.value == "sources",
       !items.contains(where: { $0.name == "source" }) {
      return "\(path)?section=boards"
    }
    if layout.besideList, let first = firstPages[path] { return first }
    return nil
  }

  private static func redirectServerFields(path: String, items: [URLQueryItem]) -> String? {
    if matches(path, "^/projects/[^/]+$"),
       let ticket = items.first(where: { $0.name == "taskId" })?.value, !ticket.isEmpty {
      var next = items.filter { $0.name != "taskId" && $0.name != "task" }
      next.append(URLQueryItem(name: "task", value: ticket))
      return withQuery(path, next)
    }
    let ignored = isRoomPath(path) ? "rootMessageId" : (path == "/threads" ? "threadId" : nil)
    if let ignored, items.contains(where: { $0.name == ignored }) {
      return withQuery(path, items.filter { $0.name != ignored })
    }
    return nil
  }

  private static func redirectDocumentAddress(path: String, items: [URLQueryItem]) -> String? {
    let parts = path.split(separator: "/").map(String.init)
    let named: String? = (parts.count == 3 && parts[0] == "knowledge-base" && parts[1] == "pages") ? parts[2] : nil
    guard named != nil || path == "/knowledge-base" else { return nil }
    let item = named?.removingPercentEncoding
      ?? items.first(where: { $0.name == "pageId" || $0.name == "folder" })?.value
    let space = items.first(where: { $0.name == "spaceId" })?.value
    guard (item?.isEmpty == false) || (space?.isEmpty == false) else { return nil }
    let rest = items.filter { !["pageId", "folder", "spaceId"].contains($0.name) }
    if let item, !item.isEmpty {
      return withQuery("/knowledge-base/pages/\(encodePathSegment(item))", rest)
    }
    return withQuery("/knowledge-base/spaces/\(encodePathSegment(space ?? ""))", rest)
  }

  public static func forwardedAdminAddress(_ address: String) -> String? {
    let path = normalizePathname(address)
    var items = queryItems(queryOf(address))
    let frag = fragmentOf(address)
    switch path {
    case "/settings/usage", "/admin/personal/usage":
      return "/admin/billing"
    case "/settings/hubspot", "/admin/personal/hubspot":
      return "/admin/apps"
    case "/admin/personal/security":
      return withQuery("/admin/security", items) + (frag.isEmpty ? "" : "#\(frag)")
    case "/settings/keys", "/admin/keys", "/admin/personal/keys":
      items.removeAll { $0.name == "scope" || $0.name == "tab" }
      items.append(URLQueryItem(name: "tab", value: "keys"))
      let dest = path.hasPrefix("/admin/") ? "/admin/security" : "/settings/security"
      return withQuery(dest, items)
    default:
      return nil
    }
  }

  public static func publicAddress(_ address: String) -> String {
    let path = normalizePathname(address)
    var items = queryItems(queryOf(address))
    if path == "/admin/security" || path == "/settings/security" {
      items.removeAll { signInRequestFields.contains($0.name) }
      return withQuery(path, items)
    }
    if ["/admin/computers", "/admin/personal/computers", "/settings/computers"].contains(path),
       items.contains(where: { $0.name == "create" }) {
      items.removeAll { $0.name == "code" }
      return withQuery(path, items)
    }
    if path.hasPrefix("/channels/") {
      items.removeAll { $0.name == "incomingCall" || $0.name == "acceptCall" }
    }
    return withQuery(path, items)
  }

  public static func callIn(_ address: String) -> (id: String, channel: String, accept: Bool)? {
    let parts = normalizePathname(address).split(separator: "/").map(String.init)
    guard parts.count >= 2, parts[0] == "channels", !parts[1].isEmpty else { return nil }
    let items = queryItems(queryOf(address))
    if let accepted = items.first(where: { $0.name == "acceptCall" })?.value, !accepted.isEmpty {
      return (accepted, parts[1], true)
    }
    if let incoming = items.first(where: { $0.name == "incomingCall" })?.value, !incoming.isEmpty {
      return (incoming, parts[1], false)
    }
    return nil
  }

  public static func messageIn(_ address: String) -> String? {
    let items = queryItems(queryOf(address))
    let id = items.first(where: { $0.name == "message" })?.value
      ?? items.first(where: { $0.name == "messageId" })?.value
    guard let id, isUUID(id) else { return nil }
    return id
  }

  public static func isSheet(_ address: String) -> Bool {
    if address == requiredApps { return true }
    let path = normalizePathname(address)
    if path == "/channels/new" { return true }
    if path == "/compose/channel" {
      let query = queryOf(address)
      return query.isEmpty || matches(query, "^projectId=[^&]+$")
    }
    return matches(path, "^(?:/account-menu|/compose/(?:project|ticket|clients-(?:list|contacts|channel|intro)))$")
  }

  public static func presenterOf(_ address: String, layout shell: CoreLayout) -> PresenterKind? {
    let layout = layoutAt(address, layout: shell)
    if isSheet(address) { return .sheet }
    let path = normalizePathname(address)
    if menuRoots.contains(path) && (!layout.besideList || path == "/channels") { return .menu }
    guard isNativePage(address, besideList: layout.besideList) else { return nil }
    return isRoomPath(path) ? .chat : .page
  }

  public static func resolve(_ raw: String, layout: CoreLayout) -> ResolvedAddress? {
    guard let canonical = canonicalAddress(raw, layout: layout) else { return nil }
    let publicAddr = readableAddress(publicAddress(canonical), layout: layout)
    let presenter = presenterOf(publicAddr, layout: layout)
    return ResolvedAddress(address: publicAddr, presenter: presenter ?? .page, missing: presenter == nil)
  }

  private static func readableAddress(_ address: String, layout: CoreLayout) -> String {
    let path = normalizePathname(address)
    let items = queryItems(queryOf(address))
    guard !items.isEmpty, presenterOf(address, layout: layout) == nil else { return address }
    if presenterOf(path, layout: layout) != nil {
      var kept: [URLQueryItem] = []
      for item in items where presenterOf(withQuery(path, kept + [item]), layout: layout) != nil {
        kept.append(item)
      }
      return withQuery(path, kept)
    }
    guard let needed = items.first(where: { presenterOf(withQuery(path, [$0]), layout: layout) != nil }) else {
      return address
    }
    var kept = [needed]
    for item in items where item != needed && presenterOf(withQuery(path, kept + [item]), layout: layout) != nil {
      kept.append(item)
    }
    return withQuery(path, kept)
  }

}

extension ScreenBarRoutes {
  public static func isNativePage(_ address: String, besideList: Bool) -> Bool {
    guard address.hasPrefix("/"), !address.contains("#"), !address.contains("\\"), !address.contains("//") else {
      return false
    }
    let path = normalizePathname(address)
    for segment in path.split(separator: "/") {
      guard let decoded = String(segment).removingPercentEncoding,
            decoded != ".", decoded != ".." else { return false }
    }
    if isSheet(address) { return true }
    if isFinancePath(path) || isAdminPagePath(path) { return true }
    if path == "/family" || path.hasPrefix("/family/") { return isFamilyPath(path) }
    if isClientsPath(path) || isDevPath(path) || isProjectsPath(path) { return true }
    if ["/channels", "/channels/new", "/threads", "/unread-messages", "/alerts"].contains(path) { return true }
    if isRoomPath(path) || isInboxPath(path) { return true }
    if matches(path, "^/channels/\(uuidPattern)(?:/threads/\(uuidPattern))?/info(?:/members(?:/add)?)?$") {
      return true
    }
    return matches(path, "^/channels/\(uuidPattern)/(?:files|search|tools/(?:browser|conversations))$")
  }

  public static func isAdminPagePath(_ path: String) -> Bool {
    guard path.hasPrefix("/admin/") || path.hasPrefix("/settings/") else { return false }
    let table = SurfaceRegistry.shared.adminPages()
    let parts = path.split(separator: "/").map(String.init)
    for template in table.pages.values {
      if template == path && !template.contains(":") { return true }
      guard template.contains(":") else { continue }
      let pattern = template.split(separator: "/").map(String.init)
      guard pattern.count == parts.count else { continue }
      if zip(pattern, parts).allSatisfy({ $0.hasPrefix(":") ? !$1.isEmpty : $0 == $1 }) { return true }
    }
    return false
  }

  public static func isClientsPath(_ path: String) -> Bool {
    path == "/comms" || path.hasPrefix("/comms/") || path == "/mail" || path.hasPrefix("/mail/")
      || path == "/calendar" || path.hasPrefix("/calendar/")
      || path.hasPrefix("/channels/inbox/mail/") || path == "/channels/inbox/all"
  }

  public static func isDevPath(_ path: String) -> Bool {
    path == "/dev" || path.hasPrefix("/dev/")
  }

  public static func isProjectsPath(_ path: String) -> Bool {
    path == "/projects" || path.hasPrefix("/projects/")
      || path == "/knowledge-base" || path.hasPrefix("/knowledge-base/")
      || path.hasPrefix("/documents/")
      || path == "/search" || path == "/news" || path == "/feedback"
      || matches(path, "^/browser-window/\(uuidPattern)$")
  }

  public static func isFinancePath(_ path: String) -> Bool {
    path == "/finance" || path.hasPrefix("/finance/") || path == "/admin/finance"
  }

  public static func isFamilyPath(_ path: String) -> Bool {
    path == "/family" || path.hasPrefix("/family/")
  }

  public static func isInboxPath(_ path: String) -> Bool {
    matches(path, "^/channels/inbox(?:/(?:direct|shared|threads|unread|compose|all|projects/[^/]+|mail/.*))?$")
  }

  public static func replacesEntry(current: String, target: String, layout: CoreLayout) -> Bool {
    let from = normalizePathname(current)
    let dest = normalizePathname(target)
    let same = from == dest
    if from == "/channels/new" { return true }
    if from == "/admin/computers/sessions" && dest == "/admin/computers/sessions" { return true }
    if isClientsPath(from) { return same }
    if isFamilyPath(from) { return same && isFamilyPath(dest) }
    if isDevPath(from) { return same }
    if matches(from, "^/projects/([^/]+)/settings$"),
       queryItems(queryOf(current)).first(where: { $0.name == "section" })?.value == "sources",
       let fromID = projectID(in: from), fromID == projectID(in: dest), dest.hasSuffix("/settings") {
      return true
    }
    if isProjectsPath(from) && isProjectsPath(dest) {
      if same { return true }
      if let fromID = projectTabID(in: from), fromID == projectTabID(in: dest) { return true }
    }
    return false
  }

  public static func creationAddress(_ value: String) -> String? {
    switch value {
    case "message": return "/channels/new"
    case "channel", "project", "ticket": return "/compose/\(value)"
    case "agent": return "/admin/agents/new"
    default:
      if value.hasPrefix("channel:") {
        let project = String(value.dropFirst("channel:".count))
        if matches(project, "^[a-zA-Z0-9_-]+$") { return "/compose/channel?projectId=\(project)" }
      }
      return nil
    }
  }

  public static func messageAddress(_ value: String) -> String? {
    let parts = value.split(separator: "/").map(String.init)
    guard parts.count == 4, parts.allSatisfy(isUUID) else { return nil }
    let thread = "/channels/\(parts[0])/threads/\(parts[1])"
    let base = parts[2] == parts[3] ? thread : "\(thread)/replies/\(parts[2])"
    return "\(base)?message=\(parts[3])"
  }

  public static func confirmedAddress(sheet: String, beneath: String?) -> String? {
    guard normalizePathname(sheet) == "/compose/clients-list" else { return nil }
    let deleted = queryItems(queryOf(sheet)).first(where: { $0.name == "delete" })?.value
    let open = beneath.flatMap { queryItems(queryOf($0)).first(where: { $0.name == "list" })?.value }
    return (deleted != nil && deleted == open) ? "/comms/customers?view=people" : nil
  }

  private static func projectID(in path: String) -> String? {
    let parts = path.split(separator: "/").map(String.init)
    guard parts.count >= 2, parts[0] == "projects" else { return nil }
    return parts[1]
  }

  private static func projectTabID(in path: String) -> String? {
    let parts = path.split(separator: "/").map(String.init)
    guard parts.count == 2 || parts.count == 3, parts[0] == "projects" else { return nil }
    let reserved: Set<String> = ["directory", "security", "shared-boards"]
    guard !reserved.contains(parts[1]) else { return nil }
    if parts.count == 3 {
      let tabs: Set<String> = ["board", "backlog", "insights", "docs", "dashboards", "settings"]
      guard tabs.contains(parts[2]) else { return nil }
    }
    return parts[1]
  }

  private static func matches(_ text: String, _ pattern: String) -> Bool {
    text.range(of: pattern, options: .regularExpression) != nil
  }
}
