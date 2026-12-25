import NessieUI
import SwiftUI

/// Settings › Security for a person, and Admin › Security with what the organisation decides beside it.
struct AdvancedSecurityScreen: View {
  let session: AdminSession
  @State private var tab: String
  @State private var version = 0
  @State private var administration: String?

  init(session: AdminSession) {
    self.session = session
    let arriving = session.query["code"] != nil || session.query["authorize"] != nil
    _tab = State(initialValue: arriving ? "programs" : session.query["tab"] ?? "keys")
  }

  private var organisation: Bool { !session.route.pathname.hasPrefix("/settings/") }
  private var administers: Bool { administration == "allowed" }

  private var tabs: [NessieTab<String>] {
    var tabs = [
      NessieTab("keys", adminText("settings.secrets.title")),
      NessieTab("programs", adminText("settings.security.nessieMcp")),
      NessieTab("devices", adminText("settings.security.activeSessions"))
    ]
    guard organisation else { return tabs }
    let manages = session.viewer.isOwnerOrAdmin
    if manages { tabs.append(NessieTab("sso", adminText("settings.sso.title"))) }
    if manages || administers { tabs.append(NessieTab("audit", adminText("shell.adminNav.items.auditLog"))) }
    if administers {
      tabs.append(NessieTab("document-sharing", adminText("knowledgeContent.publicLinks.documentSharing")))
    }
    return tabs
  }

  private var shown: String { tabs.contains { $0.value == tab } ? tab : "keys" }

  var body: some View {
    AdminScreen(
      title: adminText("settings.security.title"), path: session.route.path, onRefresh: { version += 1 }
    ) {
      NessieTabStrip(selection: Binding(get: { shown }, set: { tab = $0 }), tabs: tabs)
      switch shown {
      case "devices": AdvancedDevices(session: session, refresh: version)
      case "programs":
        AdvancedPrograms(
          session: session, refresh: version, organisation: organisation, administers: administers)
      case "sso": AdvancedSingleSignOn(session: session, refresh: version)
      case "audit": AdvancedAudit(session: session, refresh: version)
      case "document-sharing": AdvancedSharing(session: session, refresh: version)
      default: AdvancedKeys(session: session, refresh: version)
      }
    }
    .task(id: version) {
      guard organisation else { return }
      administration = (try? await session.advancedAdministration()) ?? administration ?? "unavailable"
    }
  }
}

/// What a signed-in session calls the device it runs on.
struct AdvancedDevice {
  let name: String
  let detail: String

  init(_ session: ChatValue) {
    let agent = session["userAgent"].text
    switch session["clientType"].text {
    case "native-desktop": (name, detail) = ("Nessie desktop app", "Native app on a computer")
    case "native-ios": (name, detail) = ("Nessie iOS app", "Native app on iPhone or iPad")
    case "native-android": (name, detail) = ("Nessie Android app", "Native app on Android")
    case "native-mobile": (name, detail) = ("Nessie mobile app", "Native app")
    case _ where agent.isEmpty: (name, detail) = ("Unknown device", "Browser session")
    default:
      let device = Self.device(agent)
      name = Self.browser(agent) + " on " + device.name
      detail = device.mobile ? "Mobile browser session" : "Browser session"
    }
  }

  private static func has(_ agent: String, _ marks: String...) -> Bool { marks.contains { agent.contains($0) } }

  private static func browser(_ agent: String) -> String {
    if has(agent, "Edg/", "EdgA/", "EdgiOS/") { return "Microsoft Edge" }
    if has(agent, "SamsungBrowser/") { return "Samsung Internet" }
    if has(agent, "OPR/", "Opera/") { return "Opera" }
    if has(agent, "FxiOS/", "Firefox/") { return "Firefox" }
    if has(agent, "CriOS/", "Chrome/") { return "Chrome" }
    return has(agent, "Version/") && has(agent, "Safari/") ? "Safari" : "Web browser"
  }

  private static func device(_ agent: String) -> (name: String, mobile: Bool) {
    if has(agent, "iPad") { return ("iPad", true) }
    if has(agent, "iPhone") { return ("iPhone", true) }
    if has(agent, "Android") { return (has(agent, "Mobile") ? "Android phone" : "Android tablet", true) }
    if has(agent, "Macintosh", "Mac OS X") { return ("Mac", false) }
    if has(agent, "Windows") { return ("Windows PC", false) }
    return (has(agent, "Linux") ? "Linux computer" : "Unknown device", false)
  }
}

private struct AdvancedDevices: View {
  let session: AdminSession
  let refresh: Int
  @StateObject private var actions = AdvancedActions()
  @State private var leaving: ChatValue?
  @State private var changingPassword = false

  private var local: Bool { session.viewer.providerType == "local-bootstrap" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if local {
        NessieSection {
          NessieListRow(
            adminText("settings.security.changePassword"),
            subtitle: adminText("settingsConnections.profileProvider.localAccount"), accessory: .chevron
          ) { changingPassword = true }
        }
      } else {
        AdvancedNotice(adminText("settings.security.identityProviderPassword"))
      }
      AdvancedText(adminText("settings.security.sessionsDescription"))
      AdvancedOutcome(actions: actions)
      AdvancedRead(
        key: "sessions", version: refresh + actions.version, failure: adminText("common.forms.actionFailed"),
        load: { try await session.get("/api/auth/sessions").items },
        content: { sessions in
          if sessions.isEmpty {
            NessieEmptyState(adminText("settings.security.noSessions"))
          } else {
            AdvancedPages(
              sessions, id: { $0["sessionId"].text }, title: adminText("settings.security.activeSessions")
            ) { row($0) }
          }
        })
    }
    .nessieSheet(adminText("settings.security.changePassword"), isPresented: $changingPassword, size: .large) {
      AdvancedPasswordForm(session: session) { changingPassword = false }
    }
    .nessieConfirm(
      adminText("settings.security.signOutDeviceTitle"), isPresented: .advancedPresence($leaving),
      message: adminText("settings.security.revokeSessionBody", ["name": AdvancedDevice(leaving ?? .null).name]),
      confirmTitle: adminText("settings.profile.signOut"), cancelTitle: adminText("settings.common.cancel"),
      destructive: true
    ) { if let leaving { signOut(leaving) } }
  }

  private func row(_ item: ChatValue) -> some View {
    let device = AdvancedDevice(item)
    let current = item["current"].yes
    let active = adminText("settings.security.lastActive") + " "
      + AdvancedCopy.dateTime(item["lastUsedAt"].text)
    return NessieListRow(
      device.name, subtitle: device.detail + "\n" + active,
      accessory: current ? .pill(adminText("settings.security.thisDevice"), tone: .success) : .chevron,
      subtitleLines: 3, action: current ? nil : { leaving = item })
  }

  private func signOut(_ item: ChatValue) {
    actions.run("sign-out", saying: adminText("settings.security.revokeFailed")) {
      try await session.delete("/api/auth/sessions/" + advancedSegment(item["sessionId"].text))
      actions.refresh()
    }
  }
}

/// Typed passwords live in this view only and are cleared after every attempt that reached the server.
private struct AdvancedPasswordForm: View {
  let session: AdminSession
  let close: () -> Void
  @StateObject private var actions = AdvancedActions()
  @State private var current = ""
  @State private var next = ""
  @State private var again = ""
  @State private var tried = false

  private var currentError: String? {
    tried && current.isEmpty ? adminText("settings.security.passwordRequired") : nil
  }
  private var nextError: String? {
    tried && next.count < 8 ? adminText("settings.security.passwordMinimum") : nil
  }
  private var againError: String? {
    guard tried else { return nil }
    if again.isEmpty { return adminText("common.required") }
    return again == next ? nil : adminText("settings.security.passwordMismatch")
  }

  var body: some View {
    AdvancedInput(
      label: adminText("settings.security.currentPassword"), text: $current, required: true,
      error: currentError, secure: true)
    AdvancedInput(
      label: adminText("settings.security.newPassword"), text: $next, required: true,
      help: adminText("settings.security.passwordMinimum"), error: nextError, secure: true)
    AdvancedInput(
      label: adminText("settings.security.confirmNewPassword"), text: $again, required: true,
      error: againError, secure: true)
    AdvancedOutcome(actions: actions)
    AdvancedButton(
      actions.busy == nil ? adminText("settings.security.changePassword") : adminText("settings.common.saving"),
      variant: .primary, loading: actions.busy != nil, action: save)
      .onDisappear {
        current = ""
        next = ""
        again = ""
      }
  }

  private func save() {
    tried = true
    guard currentError == nil, nextError == nil, againError == nil else { return }
    let body = ["currentPassword": current, "newPassword": next]
    actions.run("password", saying: adminText("settings.security.passwordChangeFailed")) {
      try await session.post("/api/auth/password", body)
      close()
    }
  }
}

/// How the organisation signs in. UnlikeOtherAI owns the settings; Nessie shows them and opens the way there.
private struct AdvancedSingleSignOn: View {
  let session: AdminSession
  let refresh: Int
  @StateObject private var actions = AdvancedActions()

  private let endpoint = "/api/v1/identity/organizations/current/sso"

  var body: some View {
    if !session.viewer.organizationName.isEmpty {
      AdvancedText(adminText("settings.sso.organization", ["name": session.viewer.organizationName]))
    }
    AdvancedRead(
      key: "sso", version: refresh, failure: adminText("settings.sso.unavailable"),
      load: { try await session.get(endpoint) },
      content: { status in
        if status["mode"].text == "local" {
          AdvancedNotice(adminText("settings.sso.local"))
        } else {
          connections(status)
        }
      })
  }

  @ViewBuilder private func connections(_ status: ChatValue) -> some View {
    AdvancedText(adminText("settings.sso.uoaHome"))
    if status["canManage"].yes {
      AdvancedButton(
        actions.busy == nil ? adminText("settings.sso.manage") : adminText("settings.sso.opening"),
        variant: .primary, loading: actions.busy != nil, action: manage)
    } else {
      AdvancedNotice(adminText("settings.sso.ownerManages"))
    }
    AdvancedOutcome(actions: actions)
    let connections = status["connections"].items
    if connections.isEmpty {
      NessieEmptyState(adminText("settings.sso.empty"))
    } else {
      NessieSection(adminText("settings.sso.connectionTitle")) {
        ForEach(connections, id: \.id) { connection in
          NessieListRow(
            connection["displayName"].text,
            subtitle: adminText("settings.sso.states." + connection["status"].text), subtitleLines: 3)
        }
      }
    }
    NessieSection(adminText("settings.sso.requiredTitle")) {
      NessieListRow(
        adminText("settings.sso.enforcement." + status["enforcement"].text), titleLines: 4)
    }
  }

  private func manage() {
    actions.run("manage", saying: adminText("settings.sso.openFailed"), exactly: true, recover: { error in
      (error as? ChatFailure)?.code == "SSO_MANAGEMENT_REAUTH_REQUIRED"
        ? adminText("settings.sso.reauthRequired") : nil
    }, work: {
      let address = try await session.post(endpoint + "/management-continuation")["managementUrl"].text
      guard URL(string: address)?.scheme == "https" else {
        throw ChatFailure(message: "")
      }
      session.openExternal(address)
    })
  }
}
