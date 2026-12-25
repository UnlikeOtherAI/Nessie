import SwiftUI

/// The connect prompt the Personal Assistant posts for communication accounts
/// (`metadata.card.kind == "comms_connect"`). Each provider row says whether this person already has an
/// active connection, read from their own `GET /api/v1/comms/connections`, or opens the native
/// capability picker for its sign-in; only Slack starts directly, it has no capability catalog.
/// The card reads the connections again when the person comes back.
struct NativeConnectCommsCard: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.scenePhase) private var scenePhase
  let api: ChatAPI
  let message: ChatValue
  let navigate: (String) -> Void
  @State private var connections: ChatValue = .null
  @State private var busy: String?
  @State private var problem: String?
  @State private var opened = false
  @State private var picker: IdentifiableID?

  private var providers: [String] { CompanionPlans.commsProviders(message["metadata"]) ?? [] }

  private func name(_ provider: String) -> String {
    switch provider {
    case "slack": return "Slack"
    case "google": return "Google"
    default: return "Microsoft"
    }
  }

  private func connectTitle(_ provider: String) -> String {
    switch provider {
    case "slack": return L("Connect Slack")
    case "google": return L("Connect Gmail")
    default: return L("Connect Microsoft")
    }
  }

  var body: some View {
    if !providers.isEmpty {
      NativeCardPanel {
        Text(L("Connected accounts")).font(.caption.weight(.semibold)).foregroundStyle(palette.textMuted)
        Text(L("Connect your communication accounts")).font(.headline).foregroundStyle(palette.text)
        Text(L("Communication account connection details"))
          .font(.subheadline).foregroundStyle(palette.text)
        ForEach(providers, id: \.self) { provider in row(provider) }
        if let problem { CompanionCaption(text: problem, danger: true) }
      }
      .task { await load() }
      .onChange(of: scenePhase) { _, phase in
        if phase == .active, opened { Task { await load() } }
      }
      .sheet(item: $picker) { provider in
        NavigationStack {
          ClientsCapabilityPicker(api: api, provider: provider.id) { _ in
            picker = nil
            Task { await load() }
          }
        }
      }
    }
  }

  @ViewBuilder private func row(_ provider: String) -> some View {
    let account = CompanionPlans.connectedAccount(provider, in: connections)
    HStack(spacing: 8) {
      VStack(alignment: .leading, spacing: 2) {
        Text(name(provider)).font(.subheadline.weight(.semibold)).foregroundStyle(palette.text)
        if let account, !account.isEmpty { CompanionCaption(text: account) }
      }
      Spacer(minLength: 8)
      if account != nil {
        Label(L("Connected"), systemImage: "checkmark").font(.caption.weight(.semibold))
          .foregroundStyle(palette.contentAccent)
      } else {
        NativeCardButton(
          title: busy == provider ? L("Opening…") : connectTitle(provider), prominent: true, disabled: busy != nil
        ) { connect(provider) }
      }
    }.frame(minHeight: 44).accessibilityElement(children: .combine)
  }

  @MainActor private func load() async {
    if let next = try? await api.get("/api/v1/comms/connections") { connections = next }
  }

  private func connect(_ provider: String) {
    guard busy == nil else { return }
    if ["google", "microsoft"].contains(provider) {
      picker = IdentifiableID(id: provider)
      return
    }
    if !CompanionPlans.startsFromCard(provider) {
      navigate("/settings/google")
      opened = true
      return
    }
    busy = provider
    problem = nil
    Task {
      defer { busy = nil }
      do {
        let start = try await api.get("/api/v1/comms/connections/" + provider + "/start", "POST", [:])
        if await NativeCardLinks.openSystemBrowser(start["authorizeUrl"].text) {
          opened = true
        } else {
          problem = L("Could not start the connection. Please try again.")
        }
      } catch {
        problem = L("Could not start the connection. Please try again.")
      }
    }
  }
}

/// The prompt to connect an email account (`metadata.card.kind == "email_account_connect"`). Discovery of
/// the provider, the provider's sign-in and any password entry belong to the connect screen, so this card
/// is a doorway into it: the person's own Mail for a personal mailbox, the shared email addresses screen for
/// a team's. Only an owner or admin may add a shared address, so everyone else is told who can.
struct NativeConnectEmailCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let message: ChatValue
  let navigate: (String) -> Void
  @State private var admin: Bool?

  private var scope: String? { CompanionPlans.emailScope(message["metadata"]) }

  var body: some View {
    if let scope {
      NativeCardPanel {
        Text(L("Email account")).font(.caption.weight(.semibold)).foregroundStyle(palette.textMuted)
        Text(scope == "team" ? L("Connect shared email securely") : L("Connect email securely"))
          .font(.headline).foregroundStyle(palette.text)
        Text(L("Start with the address. Nessie will find the provider and use the safest available connection method."))
          .font(.subheadline).foregroundStyle(palette.text)
        if scope == "team", admin == false {
          CompanionCaption(text: L("Only a team owner or admin can connect shared email. Ask one of them to do it."))
        } else {
          NativeCardButton(
            title: scope == "team" ? L("Connect shared email") : L("Connect email"), prominent: true,
            disabled: scope == "team" && admin == nil
          ) { navigate(CompanionPlans.emailDestination(scope: scope)) }
        }
      }.task { if scope == "team" { admin = await companionViewerIsAdmin(api) } }
    }
  }
}
