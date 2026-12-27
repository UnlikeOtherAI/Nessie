import Foundation
import NessieChat

/// Mutable shell chrome presentation state matching `mobile/src/core/navigation/chrome.ts`
/// and `mobile/src/components/native-shell-presentation.ts`.
@MainActor
public final class ShellChrome: ObservableObject {
  public struct Presentation: Equatable, Sendable {
    public var accent: String
    public var strongAccent: String
    public var background: String
    public var chromeSurface: String
    public var phoneHeaderSurface: String
    public var phoneHeaderText: String
    public var phoneOnAccent: String
    public var phoneText: String
    public var phoneTextMuted: String
    public var inactive: String
    public var listSurface: String?
    public var listText: String?
    public var listTextMuted: String?
    public var statusBarDark: Bool
    public var chatColors: [String: String]
    public var themed: Bool
    public var userID: String?
    public var userName: String?
    public var userAvatarURL: String?
    public var focusModeEnabled: Bool
    public var presence: String
    public var statusEmoji: String?
    public var textSize: String
    public var teamContextID: String?
    public var teamName: String?
    public var teamAvatarURL: String?
    public var accountPictureRevision: Int
    public var teamAvatarRevision: Int
    public var unreadNews: Int
    public var unreadAlerts: Int
    public var billingReminder: String
    public var billingHold: String
    public var attentionBadges: [String: Int]
    public var creationOffers: CreationOffers
    public var family: FamilyLook?
  }

  @Published public private(set) var state: Presentation
  public var onChange: (() -> Void)?

  private let blank: Presentation
  private var themeLogo: String?
  private var activeTeam: ReachableTeam?
  private var replacedTeamRevisions: [String: Int] = [:]

  public init(config: AppConfig) {
    let defaultState = Self.makeBlank(config: config)
    self.blank = defaultState
    if let raw = NessieChatHost.readStartupTheme() {
      self.state = Self.applyStartupTheme(raw, to: defaultState)
    } else {
      self.state = defaultState
    }
  }

  public func learn(me: MeResponse, scope: String) {
    let team = TeamDirectory.activeTeam(from: me, scope: scope)
    let samePerson = state.userID == me.userID
    let sameTeam = state.teamContextID == me.teamID
    if !sameTeam { themeLogo = nil }
    activeTeam = team
    var next = state
    next.userID = me.userID
    next.userName = me.displayName ?? me.email
    next.userAvatarURL = nil
    next.focusModeEnabled = me.focusModeEnabled
    if !samePerson {
      next.presence = "offline"
      next.statusEmoji = nil
      next.unreadNews = 0
    }
    next.textSize = me.fontScale
    if !samePerson || !sameTeam {
      next.billingReminder = ""
      next.billingHold = ""
      next.unreadAlerts = 0
      next.family = nil
      next.attentionBadges = [:]
    }
    next.teamContextID = me.teamID
    next.teamName = team?.label
    next.teamAvatarURL = openPicture()
    let projects = NavSections.sectionAllowed(me, section: "projects")
    next.creationOffers = CreationOffers(
      project: projects && me.standing != "guest",
      agent: NavSections.sectionAllowed(me, section: "admin"),
      ticket: projects && samePerson && sameTeam && state.creationOffers.ticket
    )
    commit(next)
  }

  public func applyTheme(_ palette: ThemeEngine.ResolvedPalette) {
    var next = state
    if !palette.accent.isEmpty { next.accent = palette.accent }
    if !palette.accentStrong.isEmpty { next.strongAccent = palette.accentStrong }
    if ThemeColorMath.parseRGB(palette.background)?.a != 0, !palette.background.isEmpty {
      next.background = palette.background
    }
    if !palette.chromeSurface.isEmpty { next.chromeSurface = palette.chromeSurface }
    if !palette.headerSurface.isEmpty { next.phoneHeaderSurface = palette.headerSurface }
    if !palette.headerText.isEmpty { next.phoneHeaderText = palette.headerText }
    if !palette.onAccent.isEmpty { next.phoneOnAccent = palette.onAccent }
    if !palette.text.isEmpty { next.phoneText = palette.text }
    if !palette.textMuted.isEmpty { next.phoneTextMuted = palette.textMuted }
    if !palette.inactive.isEmpty { next.inactive = palette.inactive }
    if !palette.listSurface.isEmpty { next.listSurface = palette.listSurface }
    if !palette.listText.isEmpty { next.listText = palette.listText }
    if !palette.listTextMuted.isEmpty { next.listTextMuted = palette.listTextMuted }
    if palette.scheme == "light" { next.statusBarDark = true }
    else if palette.scheme == "dark" { next.statusBarDark = false }
    next.chatColors = palette.chatColors
    next.themed = true
    commit(next)
  }

  public func setAttentionBadges(_ badges: [String: Int]) {
    var next = state
    next.attentionBadges = badges
    commit(next)
  }

  public func setOfferTicket(_ offered: Bool) {
    guard offered != state.creationOffers.ticket else { return }
    var next = state
    next.creationOffers.ticket = offered
    commit(next)
  }

  public func setPresence(_ presence: String, statusEmoji: String?) {
    var next = state
    next.presence = presence
    next.statusEmoji = statusEmoji
    commit(next)
  }

  public func setUnreadAlerts(_ count: Int) {
    var next = state
    next.unreadAlerts = count
    commit(next)
  }

  public func setUnreadNews(_ count: Int) {
    var next = state
    next.unreadNews = count
    commit(next)
  }

  public func setBilling(reminder: String, hold: String) {
    var next = state
    next.billingReminder = reminder
    next.billingHold = hold
    commit(next)
  }

  public func setFamilyLook(_ family: FamilyLook?) {
    var next = state
    next.family = family
    commit(next)
  }

  public func setBrandLogo(_ dataURI: String?) {
    guard dataURI != themeLogo else { return }
    themeLogo = dataURI
    var next = state
    next.teamAvatarURL = openPicture()
    commit(next)
  }

  public func pictureReplaced(whose: String) {
    var next = state
    if whose == "person" {
      next.accountPictureRevision += 1
      commit(next)
      return
    }
    guard let active = activeTeam else { return }
    replacedTeamRevisions[active.id, default: 0] += 1
    next.teamAvatarRevision += 1
    next.teamAvatarURL = openPicture()
    commit(next)
  }

  public func teamPicture(for team: ReachableTeam) -> String? {
    team.active ? state.teamAvatarURL : ownPicture(for: team)
  }

  public func forget() {
    themeLogo = nil
    activeTeam = nil
    var next = blank
    next.accountPictureRevision = state.accountPictureRevision
    commit(next)
  }

}

extension ShellChrome {
  public func chatPalette(bottomClearance: Double, locale: String, extra: [String: String] = [:]) -> [String: String] {
    let list = state.listSurface ?? state.chromeSurface
    let surface = nonEmpty(state.chatColors["surface"]) ?? state.background
    let text = ThemeColorMath.readableForeground(
      on: surface, preferred: nonEmpty(state.chatColors["text"]) ?? state.phoneText, fallback: state.phoneHeaderText
    )
    let ink = ThemeColorMath.readableForeground(
      on: list, preferred: nonEmpty(state.listText) ?? state.phoneText, fallback: state.phoneHeaderText
    )
    var out = state.chatColors
    out["surface"] = surface
    out["text"] = text
    out["textMuted"] = ThemeColorMath.readableForeground(
      on: surface, preferred: nonEmpty(state.chatColors["textMuted"]) ?? state.phoneTextMuted, fallback: text
    )
    out["link"] = ThemeColorMath.readableForeground(
      on: surface, preferred: nonEmpty(state.chatColors["link"]) ?? state.strongAccent, fallback: text
    )
    out["list"] = list
    out["ink"] = ink
    out["muted"] = ThemeColorMath.readableForeground(
      on: list, preferred: nonEmpty(state.listTextMuted) ?? state.phoneTextMuted, fallback: ink
    )
    out["rail"] = state.phoneHeaderSurface
    out["railInk"] = ThemeColorMath.readableForeground(
      on: state.phoneHeaderSurface, preferred: state.phoneHeaderText, fallback: state.phoneText
    )
    out["accent"] = state.accent
    out["onAccent"] = ThemeColorMath.readableForeground(on: state.accent, preferred: state.phoneOnAccent, fallback: ink)
    out["teamContextId"] = state.teamContextID ?? ""
    out["photoUserId"] = state.userID ?? ""
    out["teamPhoto"] = state.teamAvatarURL ?? ""
    out["userPhoto"] = state.userAvatarURL ?? ""
    out["userPhotoRevision"] = String(state.accountPictureRevision)
    out["teamName"] = state.teamName ?? ""
    out["userName"] = state.userName ?? ""
    out["presence"] = state.presence
    out["statusEmoji"] = state.statusEmoji ?? ""
    out["unreadNews"] = String(state.unreadNews)
    out["unreadAlerts"] = String(state.unreadAlerts)
    out["billingReminder"] = state.billingReminder
    out["billingHold"] = state.billingHold
    out["focus"] = state.focusModeEnabled ? "true" : "false"
    out["clearance"] = String(Int(bottomClearance.rounded()))
    out["language"] = locale
    out["textSize"] = state.textSize
    if let family = state.family {
      out["view"] = family.view
      let map = Dictionary(uniqueKeysWithValues: family.people.map { ($0.name, $0.colour) })
      out["people"] = JSONStringify.encode(map)
    }
    for (k, v) in extra { out[k] = v }
    return out
  }

  public func startupThemeJSON() -> String {
    var dict: [String: Any] = [
      "type": "theme", "accent": state.accent, "accentStrong": state.strongAccent,
      "background": state.background, "chatColors": state.chatColors,
      "focusModeEnabled": state.focusModeEnabled, "headerSurface": state.phoneHeaderSurface,
      "headerText": state.phoneHeaderText, "inactive": state.inactive,
      "onAccent": state.phoneOnAccent, "scheme": state.statusBarDark ? "light" : "dark",
      "surface": state.chromeSurface, "text": state.phoneText, "textMuted": state.phoneTextMuted,
    ]
    if let list = state.listSurface { dict["listSurface"] = list }
    if let lt = state.listText { dict["listText"] = lt }
    if let ltm = state.listTextMuted { dict["listTextMuted"] = ltm }
    return JSONStringify.object(dict)
  }

  private func openPicture() -> String? {
    themeLogo ?? activeTeam.flatMap(ownPicture)
  }

  private func ownPicture(for team: ReachableTeam) -> String? {
    guard let image = team.image, !image.isEmpty else { return nil }
    let rev = replacedTeamRevisions[team.id] ?? 0
    guard rev > 0 else { return image }
    return image.contains("?") ? "\(image)&v=\(rev)" : "\(image)?v=\(rev)"
  }

  private func commit(_ next: Presentation) {
    guard next != state else { return }
    state = next
    onChange?()
  }

  private func nonEmpty(_ value: String?) -> String? {
    guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
    return trimmed
  }

  private static func makeBlank(config: AppConfig) -> Presentation {
    let chrome = config.chrome
    return Presentation(
      accent: chrome.accent, strongAccent: chrome.accentStrong,
      background: config.isFamily ? chrome.paper : "#1a1d21",
      chromeSurface: config.isFamily ? chrome.paper : "#222629",
      phoneHeaderSurface: config.isFamily ? chrome.paper : "#2b2018",
      phoneHeaderText: config.isFamily ? chrome.ink : "#fffdf8",
      phoneOnAccent: "#fffdf8", phoneText: chrome.ink, phoneTextMuted: chrome.muted,
      inactive: chrome.muted, listSurface: nil, listText: nil, listTextMuted: nil,
      statusBarDark: config.isFamily, chatColors: [:], themed: false,
      userID: nil, userName: nil, userAvatarURL: nil, focusModeEnabled: false,
      presence: "offline", statusEmoji: nil, textSize: "medium",
      teamContextID: nil, teamName: nil, teamAvatarURL: nil,
      accountPictureRevision: 0, teamAvatarRevision: 0, unreadNews: 0, unreadAlerts: 0,
      billingReminder: "", billingHold: "", attentionBadges: [:],
      creationOffers: CreationOffers(project: true, agent: true, ticket: false), family: nil
    )
  }

  private static func applyStartupTheme(_ raw: String, to base: Presentation) -> Presentation {
    let json = JSONValue.decode(raw)
    guard json["type"].text == "theme" else { return base }
    var next = base
    if let v = json["accent"].stringValue, !v.isEmpty { next.accent = v }
    if let v = json["accentStrong"].stringValue, !v.isEmpty { next.strongAccent = v }
    if let v = json["background"].stringValue, !v.isEmpty { next.background = v }
    if let v = json["surface"].stringValue, !v.isEmpty { next.chromeSurface = v }
    if let v = json["headerSurface"].stringValue, !v.isEmpty { next.phoneHeaderSurface = v }
    if let v = json["headerText"].stringValue, !v.isEmpty { next.phoneHeaderText = v }
    if let v = json["onAccent"].stringValue, !v.isEmpty { next.phoneOnAccent = v }
    if let v = json["text"].stringValue, !v.isEmpty { next.phoneText = v }
    if let v = json["textMuted"].stringValue, !v.isEmpty { next.phoneTextMuted = v }
    if let v = json["inactive"].stringValue, !v.isEmpty { next.inactive = v }
    next.listSurface = json["listSurface"].stringValue ?? next.listSurface
    next.listText = json["listText"].stringValue ?? next.listText
    next.listTextMuted = json["listTextMuted"].stringValue ?? next.listTextMuted
    if let scheme = json["scheme"].stringValue { next.statusBarDark = scheme == "light" }
    if let focus = json["focusModeEnabled"].boolValue { next.focusModeEnabled = focus }
    var colors: [String: String] = [:]
    for (k, v) in json["chatColors"].objectValue {
      if let text = v.stringValue { colors[k] = text }
    }
    if !colors.isEmpty { next.chatColors = colors }
    next.themed = true
    return next
  }
}
