import NessieUI
import SwiftUI

/// What one app says about itself: its state, its one action and why it cannot be connected.
enum AppsCard {
  struct Status {
    let label: String
    let detail: String
    let tone: NessieTone
  }

  struct Action {
    enum Kind: Equatable {
      case connect
      case open(String)
      case disabled(String)
    }
    let kind: Kind
    let label: String
  }

  static func path(_ app: ChatValue, tab: String? = nil) -> String {
    let id = app["slug"].appsText ?? app.id
    return "/admin/apps/\(adminSegment(id))" + (tab.map { "?tab=\($0)" } ?? "")
  }

  static func openPath(_ app: ChatValue) -> String { app["integrationPath"].appsText ?? path(app) }

  static func icon(_ app: ChatValue) -> NessieRowLeading {
    .avatar(NessieAvatar(name: app["displayName"].text, size: .md, shape: .tile))
  }

  static func category(_ key: String) -> String {
    let parts = key.split(separator: "_")
    let camel = parts.enumerated().map { $0.offset == 0 ? String($0.element) : $0.element.capitalized }.joined()
    return adminText("apps.category.\(camel)")
  }

  static func accounts(_ count: Int) -> String { AppsText.adminPlural("apps.app.account", count) }

  private static func unhealthy(_ app: ChatValue, single: String, several: String) -> String {
    let count = app["connectionCount"].count
    if count > 1 { return adminText("apps.app.capabilityStatus", ["count": String(count), "status": several]) }
    return single
  }

  static func status(_ app: ChatValue) -> Status? {
    let count = app["connectionCount"].count
    let builtinReady = app["distribution"].text == "builtin" && app["integrationPath"].appsText == nil
      && app["state"].text == "available"
    if builtinReady { return Status(label: adminText("apps.app.alwaysAvailable"), detail: "", tone: .neutral) }
    switch app["state"].text {
    case "connecting":
      return Status(
        label: adminText("apps.app.connecting"), detail: adminText("apps.app.connectingHelp"), tone: .accent)
    case "connected":
      return Status(
        label: adminText("apps.app.connected"), detail: adminText("apps.app.connectedHelp"), tone: .success)
    case "multiple_accounts":
      return Status(
        label: "\(accounts(count)) \(adminText("apps.app.connected").lowercased())",
        detail: adminText("apps.app.multipleConnected", ["count": String(count)]), tone: .success)
    case "auth_expired":
      return Status(
        label: adminText("apps.app.needsReconnect"),
        detail: unhealthy(
          app, single: adminText("apps.app.expiredHelp"), several: adminText("apps.app.statusNeedsSignIn")),
        tone: .warning)
    case "error":
      return Status(
        label: adminText("apps.app.connectionError"),
        detail: unhealthy(
          app, single: adminText("apps.app.errorHelp"), several: adminText("apps.app.statusCouldNotReach")),
        tone: .danger)
    case "paused":
      return Status(
        label: adminText("apps.app.turnedOff"),
        detail: count > 1
          ? adminText("apps.app.pausedMany", ["count": String(count)]) : adminText("apps.app.pausedHelp"),
        tone: .neutral)
    case "disabled":
      return Status(label: adminText("apps.app.unavailable"), detail: "", tone: .neutral)
    case "unavailable":
      return Status(label: adminText("apps.app.unavailableNow"), detail: "", tone: .neutral)
    default:
      return nil
    }
  }

  static func unavailableReason(_ app: ChatValue) -> String? {
    if app["managedByIntegration"].yes { return adminText("apps.app.managedIntegration") }
    if app["locked"].yes { return adminText("apps.app.managed") }
    if app["operatorNotEnabled"].yes { return adminText("apps.app.operatorNotEnabled") }
    if app["state"].text == "disabled" {
      return app["trustLevel"].text == "blocked" ? adminText("apps.app.blocked") : adminText("apps.app.retired")
    }
    if app["state"].text == "unavailable" { return adminText("apps.app.unreachable") }
    return nil
  }

  private static func builtinAction(_ app: ChatValue, _ target: String) -> Action? {
    if app["operatorNotEnabled"].yes {
      return Action(
        kind: .disabled(adminText("apps.app.operatorNotEnabled")), label: adminText("apps.app.notAvailableYet"))
    }
    switch app["state"].text {
    case "available": return Action(kind: .open(target), label: adminText("apps.app.connect"))
    case "auth_expired": return Action(kind: .open(target), label: adminText("apps.app.reconnect"))
    case "error": return Action(kind: .open(target), label: adminText("apps.app.retry"))
    case "disabled", "unavailable": return nil
    default: return Action(kind: .open(target), label: adminText("apps.app.manage"))
    }
  }

  static func action(_ app: ChatValue) -> Action? {
    if let target = app["integrationPath"].appsText { return builtinAction(app, target) }
    if app["distribution"].text == "builtin" && app["state"].text == "available" {
      return Action(kind: .open(path(app)), label: adminText("apps.app.open"))
    }
    let blocked = unavailableReason(app)
    let accountsTab = path(app, tab: "accounts")
    func act(_ label: String, connects: Bool) -> Action {
      if let blocked { return Action(kind: .disabled(blocked), label: label) }
      return Action(kind: connects ? .connect : .open(accountsTab), label: label)
    }
    switch app["state"].text {
    case "available": return act(adminText("apps.app.connect"), connects: true)
    case "connecting": return Action(kind: .open(accountsTab), label: adminText("apps.app.finishSetup"))
    case "connected", "multiple_accounts":
      return Action(kind: .open(accountsTab), label: adminText("apps.app.manage"))
    case "paused": return Action(kind: .open(accountsTab), label: adminText("apps.app.viewAccounts"))
    case "auth_expired": return act(adminText("apps.app.reconnect"), connects: false)
    case "error": return act(adminText("apps.app.retry"), connects: false)
    default: return nil
    }
  }

  static func kind(_ app: ChatValue) -> String? {
    if app["featured"].yes { return adminText("apps.app.featured") }
    if app["distribution"].text == "builtin" { return adminText("apps.app.builtIn") }
    if app["distribution"].text == "remote" { return adminText("apps.app.remote") }
    return nil
  }

  static func meta(_ app: ChatValue) -> String? {
    if case .number = app["toolCount"] {
      return AppsText.adminPlural("apps.app.capability", app["toolCount"].count)
    }
    if let vendor = app["vendor"].appsText { return adminText("apps.app.accountByVendor", ["vendor": vendor]) }
    return nil
  }

  static func trustState(_ app: ChatValue) -> String {
    if app["trustLevel"].text == "blocked" { return "blocked" }
    if let nessie = app["nessieApp"].appsText { return nessie == "connector" ? "reviewed" : "made" }
    let classification = app["appSource"].text == "nessie_catalog" ? nil : app["classification"].appsText
    if app["nessieApproved"].yes || classification == "nessie_approved" || classification == "checked" {
      return "reviewed"
    }
    if app["madeByNessie"].yes || classification == "nessie_made"
      || (classification == nil && app["trustLevel"].text == "nessie") {
      return "made"
    }
    return "notReviewed"
  }

  static func trustLabel(_ app: ChatValue) -> (label: String, help: String, tone: NessieTone) {
    switch trustState(app) {
    case "blocked":
      return (adminText("apps.trust.blocked"), adminText("apps.trust.blockedHelp"), .danger)
    case "reviewed":
      let help = app["nessieApp"].text == "connector"
        ? adminText("apps.trust.reviewedListingHelp") : adminText("apps.trust.reviewedHelp")
      return (adminText("apps.trust.reviewed"), help, .success)
    case "made":
      if app["distribution"].text == "builtin" {
        return (adminText("apps.trust.builtIn"), adminText("apps.trust.builtInHelp"), .accent)
      }
      return (adminText("apps.trust.made"), adminText("apps.trust.madeHelp"), .accent)
    default:
      return (adminText("apps.trust.notReviewed"), adminText("apps.trust.notReviewedHelp"), .neutral)
    }
  }

  /// One app of a list: its name, what it does, its state, and the state's sentence under it.
  struct Row: View {
    let session: AdminSession
    let app: ChatValue
    var provenance: String?
    let onConnect: () -> Void

    var body: some View {
      let status = AppsCard.status(app)
      let action = AppsCard.action(app)
      let trust = AppsCard.trustState(app) == "notReviewed" ? nil : AppsCard.trustLabel(app).label
      NessieListRow(
        app["displayName"].text,
        subtitle: [app["shortDescription"].appsText, provenance, subtitle(status: status, trust: trust)]
          .compactMap { $0 }.joined(separator: "\n"),
        leading: AppsCard.icon(app),
        accessory: status.map { .pill($0.label, tone: $0.tone) } ?? .chevron,
        subtitleLines: 5
      ) {
        session.open(AppsCard.openPath(app))
      }
      if let action, differs(action) {
        AppsAction(title: action.label, disabled: disabledReason(action) != nil) {
          switch action.kind {
          case .connect: onConnect()
          case .open(let target): session.open(target)
          case .disabled: break
          }
        }
      }
    }

    private func subtitle(status: Status?, trust: String?) -> String? {
      let line = AppsText.join([
        AppsCard.category(app["primaryCategory"].text), AppsCard.meta(app), AppsCard.kind(app), trust,
      ])
      return AppsText.join([line, status?.detail])
    }

    private func differs(_ action: Action) -> Bool {
      if case .open(let target) = action.kind { return target != AppsCard.openPath(app) }
      return true
    }

    private func disabledReason(_ action: Action) -> String? {
      if case .disabled(let reason) = action.kind { return reason }
      return nil
    }
  }
}
