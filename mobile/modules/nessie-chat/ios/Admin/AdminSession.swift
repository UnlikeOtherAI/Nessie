import NessieUI
import SwiftUI

/// Looks up a localized string in `Admin.xcstrings` (`namespace.key`) and interpolates `{{var}}` placeholders.
func adminText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "Admin")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

/// Viewer identity and permissions loaded from `/api/auth/me` for the current team grant.
struct AdminViewer: Equatable {
  let raw: ChatValue
  var userID: String { raw["user"]["id"].text }
  var displayName: String { raw["user"]["displayName"].text }
  var email: String { raw["user"]["email"].text }
  var superAdmin: Bool { raw["user"]["superAdmin"].yes }
  var safeguardingReviewer: Bool { superAdmin && raw["user"]["safeguardingReviewer"].yes }
  var roleIds: [String] { raw["user"]["roleIds"].items.map(\.text) }
  var isOwner: Bool { roleIds.contains("owner") }
  var isAdmin: Bool { roleIds.contains("admin") }
  var isOwnerOrAdmin: Bool { isOwner || isAdmin }
  var standing: String { raw["context"]["standing"].text }
  var isGuest: Bool { standing == "guest" }
  var teamID: String { raw["context"]["teamId"].text }
  var teamName: String { AdminPlace(raw).team }
  var organizationID: String { raw["context"]["organizationId"].text }
  var organizationName: String { AdminPlace(raw).organization }
  var teamInterface: String { raw["context"]["teamInterface"].text }
  var providerType: String { raw["auth"]["providerType"].text }
  var isUOA: Bool { providerType == "uoa" }
  var authProviderID: String { raw["auth"]["providerId"].text }
  var allowedSections: [String] { raw["context"]["allowedSections"].items.map(\.text) }
  var writesToClients: Bool { allowedSections.isEmpty || allowedSections.contains("comms") }
}

/// The names of the team and organisation this session is on: UOA's directory entry, else the membership row
/// (`activeTeam` in `admin/src/lib/teams.ts`). The session's own `context` carries ids only.
private struct AdminPlace {
  var team = ""
  var organization = ""

  init(_ me: ChatValue) {
    let teamID = me["context"]["teamId"].text
    let memberships = me["memberships"].items
    let directory = me["uoaTeams"].items
    let entry = directory.first { $0["active"].yes }
      ?? directory.first { $0["teamId"].text == teamID || $0["avatarTeamId"].text == teamID }
    team = entry?["label"].text ?? ""
    organization = entry?["orgName"].text ?? ""
    if team.isEmpty {
      let rows = memberships.flatMap { $0["projects"].items }.flatMap { $0["teams"].items }
      team = rows.first { $0["teamId"].text == teamID }?["teamName"].text ?? ""
    }
    if organization.isEmpty {
      let id = me["context"]["organizationId"].text
      organization = memberships.first { $0["organizationId"].text == id }?["organizationName"].text ?? ""
    }
  }
}

/// Shared session & action helper passed into every native Admin screen on iOS.
struct AdminSession {
  let api: ChatAPI
  let route: AdminRoute
  let action: ChatAction
  let viewer: AdminViewer

  var active: Bool { api.isActive }
  var query: [String: String] { route.query }

  func open(_ address: String) {
    guard active, address.hasPrefix("/"), !address.hasPrefix("//") else { return }
    action("navigate", address)
  }

  func back() {
    if active { action("back", "") }
  }

  func follow(_ url: String) {
    if active { action("follow", url) }
  }

  func openExternal(_ url: String) {
    if active { action("open-external", url) }
  }

  func openBrowser() {
    if active { action("open-browser", "") }
  }

  func signOut() {
    if active { action("logout", "") }
  }

  func switchTeam(_ teamID: String) {
    if active { action("switch-team", teamID) }
  }

  func pictureReplaced() {
    if active { action("picture-replaced", "") }
  }

  func teamPictureReplaced() {
    if active { action("team-picture-replaced", "") }
  }

  func refreshSession() {
    if active { action("renew", "") }
  }

  func openDictation() {
    if active { action("open-dictation", "") }
  }

  func get(_ path: String) async throws -> ChatValue {
    try await api.get(path, "GET", nil, forceNetwork: true)
  }

  func page(_ path: String) async throws -> ChatValue {
    try await api.page(path, "GET", nil, forceNetwork: true)
  }

  @discardableResult
  func post(_ path: String, _ body: [String: Any] = [:]) async throws -> ChatValue {
    try await api.get(path, "POST", body, forceNetwork: true)
  }

  @discardableResult
  func patch(_ path: String, _ body: [String: Any] = [:]) async throws -> ChatValue {
    try await api.get(path, "PATCH", body, forceNetwork: true)
  }

  @discardableResult
  func put(_ path: String, _ body: [String: Any] = [:]) async throws -> ChatValue {
    try await api.get(path, "PUT", body, forceNetwork: true)
  }

  @discardableResult
  func delete(_ path: String, _ body: [String: Any]? = nil) async throws -> ChatValue {
    try await api.get(path, "DELETE", body, forceNetwork: true)
  }

  func errorMessage(_ error: Error, fallback: String? = nil) -> String {
    if let failure = error as? ChatFailure, !failure.message.isEmpty { return failure.message }
    return fallback ?? adminText("common.forms.actionFailed")
  }
}

/// Standard native Admin screen wrapper with pull-to-refresh, billing-hold banner and `NessieUI` chrome.
struct AdminScreen<Content: View>: View {
  @EnvironmentObject private var palette: ChatPalette
  let title: String
  let path: String
  let onRefresh: (@Sendable () async -> Void)?
  let content: Content

  init(
    title: String, path: String = "", onRefresh: (@Sendable () async -> Void)? = nil,
    @ViewBuilder content: () -> Content
  ) {
    self.title = title
    self.path = path
    self.onRefresh = onRefresh
    self.content = content()
  }

  private var words: NessieStrings {
    var strings = palette.conversationStrings
    strings.previous = L("Previous")
    strings.next = L("Next")
    strings.pageOf = L("Page %1$lld of %2$lld").replacingOccurrences(of: "lld", with: "d")
    return strings
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: onRefresh) {
      if path.hasPrefix("/admin/billing"),
         let notice = BillingNotice(palette.values["billingHold"], locale: palette.contentLocale) {
        NessieNotice(notice.body, title: notice.title, tone: .warning) {}.nessiePageMargin()
      }
      content
    }
    .navigationTitle(title)
    .navigationBarTitleDisplayMode(.inline)
    .nessieTheme(palette.conversationTheme)
    .environment(\.nessieStrings, words)
  }
}

/// Reusable pagination footer matching the web Admin pagination contract.
struct AdminPager: View {
  let page: Int
  let pageCount: Int
  let total: Int?
  let pageSize: Int
  let onPage: (Int) -> Void
  let onPageSize: ((Int) -> Void)?

  init(
    page: Int, pageCount: Int, total: Int? = nil, pageSize: Int = 25,
    onPage: @escaping (Int) -> Void, onPageSize: ((Int) -> Void)? = nil
  ) {
    self.page = page
    self.pageCount = max(1, pageCount)
    self.total = total
    self.pageSize = pageSize
    self.onPage = onPage
    self.onPageSize = onPageSize
  }

  var body: some View {
    if pageCount > 1 || page > 1 || (onPageSize != nil && (total ?? 0) > 25) {
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        NessiePager(
          page: page, pageCount: pageCount, hasNext: page < pageCount,
          onPrevious: { if page > 1 { onPage(page - 1) } },
          onNext: { if page < pageCount { onPage(page + 1) } }
        )
        if let onPageSize {
          let sizes = Array(Set([pageSize, 10, 25, 50, 100])).sorted()
          NessieSelect(
            adminText("common.pagination.itemsPerPage"),
            selection: Binding(get: { pageSize }, set: { onPageSize($0) }),
            options: sizes.map { NessieOption($0, String($0)) }
          )
          .nessiePageMargin()
        }
      }
    }
  }
}

/// Encodes a single path segment safely for API URLs.
func adminSegment(_ value: String) -> String {
  value.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? value
}

private let adminQueryAllowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))

/// Encodes a query parameter value safely for API URLs (including `+`, `&`, `=`).
func adminQuery(_ value: String) -> String {
  value.addingPercentEncoding(withAllowedCharacters: adminQueryAllowed) ?? value
}
