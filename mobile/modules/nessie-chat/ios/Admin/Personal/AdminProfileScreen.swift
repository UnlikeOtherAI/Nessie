import NessieUI
import SwiftUI

/// `/settings/profile`: who the person is in this team, and the doorways to their own settings.
struct AdminProfileScreen: View {
  let session: AdminSession
  @StateObject var runner = AdminPersonalRunner()
  @State var statuses: [ChatValue] = []
  @State var provider: ChatValue = .null
  @State var portrait: UIImage?
  @State var sheet: AdminProfileSheet?

  private var viewer: AdminViewer { session.viewer }

  var body: some View {
    AdminScreen(
      title: adminText("settings.profile.title"), path: session.route.path,
      onRefresh: { [runner] in await runner.refresh() }
    ) {
      identity
      links
      if !viewer.isGuest && viewer.isUOA { AdminProfileTelephone(session: session, runner: runner) }
      if viewer.writesToClients { AdminProfileSignature(session: session) }
      AdminProfileUsage(session: session)
      NessieButtonRow {
        NessieButton(adminText("settings.profile.signOut"), icon: .signOut) { session.signOut() }
      }
      .nessiePageMargin()
    }
    .task(id: runner.version) { await read() }
    .nessieSheet(
      adminText("settings.avatar.title"), isPresented: shown(.photo), size: .large
    ) {
      AdminProfilePicture(session: session, portrait: portrait) { runner.refresh() }
    }
    .nessieSheet(
      adminText("settings.personSettings.title"), isPresented: shown(.personal), size: .large
    ) {
      AdminProfilePersonSettings(session: session)
    }
  }

  private var identity: some View {
    NessieSection {
      NessieListRow(
        viewer.displayName.isEmpty ? viewer.email : viewer.displayName,
        subtitle: viewer.email.isEmpty ? nil : viewer.email, meta: activeStatus,
        leading: .avatar(NessieAvatar(name: viewer.displayName, image: portrait.map { Image(uiImage: $0) })))
      NessieValueRow(adminText("settings.profile.organisation"), value: viewer.organizationName)
      NessieValueRow(adminText("settings.profile.team"), value: viewer.teamName)
      NessieListRow(
        adminText("settings.profile.provider"), subtitle: providerName,
        meta: provider["url"].text.isEmpty ? nil : provider["url"].text)
    }
  }

  private var links: some View {
    NessieSection {
      NessieListRow(adminText("settings.avatar.title"), accessory: .chevron) { sheet = .photo }
      NessieListRow(adminText("settings.statuses.title"), accessory: .chevron) {
        session.open(adminPersonalPath(session, "status"))
      }
      NessieListRow(
        adminText("settings.personSettings.title"),
        subtitle: adminText("settings.personSettings.description"), accessory: .chevron
      ) { sheet = .personal }
      NessieListRow(adminText("settings.notifications.title"), accessory: .chevron) {
        session.open(adminPersonalPath(session, "notifications"))
      }
    }
  }

  private var activeStatus: String? {
    guard let status = statuses.first(where: { $0["activeNow"].yes }) else { return nil }
    let parts = [status["emoji"].text, status["label"].text].filter { !$0.isEmpty }
    return parts.isEmpty ? nil : parts.joined(separator: " ")
  }

  private var providerName: String {
    let keys = [
      "uoa": "unlikeOtherAuthenticator", "oidc": "openIdConnect", "saml": "saml",
      "local-bootstrap": "localAccount", "custom": "custom",
    ]
    guard let key = keys[viewer.providerType] else {
      return provider["label"].text.isEmpty ? viewer.authProviderID : provider["label"].text
    }
    return adminText("settingsConnections.profileProvider." + key)
  }

  private func shown(_ value: AdminProfileSheet) -> Binding<Bool> {
    Binding(get: { sheet == value }, set: { if !$0 { sheet = nil } })
  }

  private func read() async {
    let list = try? await session.get("/api/v1/identity/statuses")
    let providers = try? await session.get("/api/auth/providers")
    let picture = await adminPersonalPortrait(session)
    if Task.isCancelled { return }
    provider = providers?.items.first { $0["providerId"].text == viewer.authProviderID } ?? .null
    statuses = list?.items ?? []
    portrait = picture
  }
}

private struct AdminProfileUsage: View {
  let session: AdminSession
  @EnvironmentObject private var palette: ChatPalette

  var body: some View {
    if let choice = palette.values["productCounts"], !choice.isEmpty {
      let enabled = choice == "on" || choice == "saving-on"
      let saving = choice == "saving-on" || choice == "saving-off"
      let status = enabled ? adminText("settings.productUsage.on") : adminText("settings.productUsage.off")
      NessieSection(adminText("settings.productUsage.title")) {
        NessieSwitchRow(
          adminText("settings.productUsage.choice"), detail: saving ? adminText("common.saving") : status,
          isOn: Binding(get: { enabled }, set: save), isBusy: saving)
        AdvancedFold(adminText("settings.productUsage.detailsTitle")) {
          AdminPersonalHint(text: adminText("settings.productUsage.phoneDetails"))
        }
        AdvancedFold(adminText("settings.productUsage.privacyTitle")) {
          AdminPersonalHint(text: adminText("settings.productUsage.privacy"))
        }
        AdvancedFold(adminText("settings.productUsage.retentionTitle")) {
          AdminPersonalHint(text: adminText("settings.productUsage.retention"))
        }
      }
      if choice == "failed" {
        NessieNotice(adminText("settings.productUsage.saveError"), tone: .danger) {
          NessieButton(adminText("settings.productUsage.saveOff")) { save(false) }
        }
        .nessiePageMargin()
      }
    }
  }

  private func save(_ enabled: Bool) {
    if session.active { session.action("product-counts", enabled ? "on" : "off") }
  }
}

enum AdminProfileSheet: Equatable {
  case photo, personal
}
