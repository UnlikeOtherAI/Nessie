import Foundation
import UIKit

/// Fetches team custom themes, organisation custom palette, and uploaded team logo, reacts to
/// dark-mode / navigation changes, and publishes resolved colours to `ShellChrome`.
@MainActor
public final class ThemeWatchService {
  private let config: AppConfig
  private let chrome: ShellChrome
  private let store: SessionStore
  private let nav: NavController

  private var active = false
  private var ran = false
  private var look: ThemeEngine.Look?
  private var customThemes: [ThemeEngine.UploadedTheme] = []
  private var effectiveDefault: String?
  private var catalogueLoaded = false
  private var orgThemeLoaded = false
  private var orgTheme: ThemeEngine.EvaluatedOrgTheme?
  private var failed = false
  private var uploadedTeamAvatar = false
  private var askedAvatarRevision: Int?
  private var revision = 0
  private var lastDrawnKey = ""
  private var unknownChoice = ""
  private var lastAddress: String?
  private var systemDark = UITraitCollection.current.userInterfaceStyle == .dark

  public init(config: AppConfig, chrome: ShellChrome, store: SessionStore, nav: NavController) {
    self.config = config
    self.chrome = chrome
    self.store = store
    self.nav = nav
  }

  public var signInTheme: String {
    guard let look else { return ThemeEngine.signInTheme(applied: "nessie", appearance: nil) }
    return ThemeEngine.signInTheme(
      applied: look.applied,
      appearance: look.custom?.appearance ?? look.organization?.colorScheme
    )
  }

  public func start() {
    stop()
    active = true
    customThemes = []
    effectiveDefault = nil
    catalogueLoaded = false
    orgThemeLoaded = false
    orgTheme = nil
    failed = false
    uploadedTeamAvatar = false
    askedAvatarRevision = nil
    lastDrawnKey = ""
    unknownChoice = ""
    lastAddress = nav.state.top?.address
    let keeps = !ran && chrome.state.themed
    ran = true
    draw(keeps: keeps)
    Task { [weak self] in await self?.readRemote(keeps: keeps) }
  }

  public func stop() {
    active = false
    look = nil
  }

  public func setSystemDark(_ dark: Bool) {
    guard dark != systemDark else { return }
    systemDark = dark
    if active { draw(keeps: false) }
  }

  public func onForeground() {
    guard active else { return }
    draw(keeps: false)
    updateBrand()
    Task { [weak self] in await self?.readRemote(keeps: false) }
  }

  public func onSessionUpdated() {
    guard active else { return }
    draw(keeps: false)
  }

  public func onNavigationChanged() {
    guard active else { return }
    let from = lastAddress
    let now = nav.state.top?.address
    lastAddress = now
    if isAppearance(from) && !isAppearance(now) {
      Task { [weak self] in await self?.readRemote(keeps: false) }
    }
    draw(keeps: false)
  }

  public func onChromeChanged() {
    guard active, askedAvatarRevision != nil, look != nil else { return }
    updateBrand()
  }

  private func isAppearance(_ address: String?) -> Bool {
    guard let address else { return false }
    let path = ScreenBarRoutes.normalizePathname(address)
    return path == "/settings/appearance" || path == "/admin/personal/appearance"
  }

  private func readRemote(keeps: Bool) async {
    guard active else { return }
    async let themesReq: JSONValue? = try? store.http.readData("/api/v1/identity/themes")
    async let orgReq: JSONValue? = try? store.http.readData("/api/v1/identity/organizations/current")
    let (themesData, orgData) = await (themesReq, orgReq)
    guard active else { return }
    if let themesData {
      catalogueLoaded = true
      customThemes = themesData["themes"].arrayValue.compactMap(ThemeEngine.parseUploadedTheme)
      effectiveDefault = themesData["effectiveDefault"].stringValue
    }
    if let orgData {
      orgThemeLoaded = true
      orgTheme = ThemeEngine.evaluateOrganizationTheme(orgData["theme"])
    }
    failed = (themesData == nil || orgData == nil)
    revision += 1
    draw(keeps: keeps)
  }

  private func draw(keeps: Bool) {
    guard active, let me = store.session?.me else { return }
    let serverChoice = me.themeChoice
    let customIDs = customThemes.map { "custom:\($0.id)" }
    let resolved = ThemeEngine.resolveThemeChoice(
      serverChoice: serverChoice,
      systemDark: systemDark,
      organizationHasTheme: orgTheme != nil,
      defaultChoice: catalogueLoaded ? effectiveDefault : nil,
      availableCustomThemes: customIDs
    )
    if catalogueLoaded, let choice = serverChoice, choice.hasPrefix("custom:"),
       unknownChoice != choice, !customIDs.contains(choice) {
      unknownChoice = choice
      Task { [weak self] in await self?.readRemote(keeps: false) }
    }
    let familyView = config.isFamily ? NavSections.familyPresentation(for: me) : nil
    let needsCat = serverChoice == nil || serverChoice == "team-default" || (serverChoice?.hasPrefix("custom:") == true)
    let missing = familyView == nil
      && ((needsCat && !catalogueLoaded) || (resolved.choice == "organization" && !orgThemeLoaded))
    if missing && (keeps || !failed) { return }

    let single = !nav.state.layout.besideList
    let custom = customThemes.first(where: { "custom:\($0.id)" == resolved.applied })
    let nextLook = ThemeEngine.Look(
      applied: resolved.applied, custom: custom, organization: orgTheme,
      single: single, dark: systemDark, focus: me.focusModeEnabled, familyView: familyView
    )
    look = nextLook
    let key = "\(revision)|\(resolved.applied)|\(systemDark)|\(single)|\(me.focusModeEnabled)|\(familyView ?? "")"
    guard key != lastDrawnKey else { return }
    lastDrawnKey = key
    chrome.applyTheme(ThemeEngine.resolvePalette(nextLook))
    updateBrand()
  }

  private func updateBrand() {
    let logo = look?.custom?.teamLogoBase64
    chrome.setBrandLogo((logo != nil && !uploadedTeamAvatar) ? "data:image/png;base64,\(logo ?? "")" : nil)
    if logo != nil && askedAvatarRevision != chrome.state.teamAvatarRevision {
      Task { [weak self] in await self?.checkUploadedTeamPicture() }
    }
  }

  private func checkUploadedTeamPicture() async {
    let targetRev = chrome.state.teamAvatarRevision
    askedAvatarRevision = targetRev
    do {
      let (_, response) = try await store.http.send("/api/v1/identity/team/avatar")
      guard active, askedAvatarRevision == targetRev else { return }
      let ok = (200...299).contains(response.statusCode)
      uploadedTeamAvatar = ok && response.value(forHTTPHeaderField: "x-uoa-avatar-source") != "generated"
      updateBrand()
    } catch {
      askedAvatarRevision = nil
    }
  }
}
