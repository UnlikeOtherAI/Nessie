import NessieUI
import SwiftUI

/// Renders every overlay managed by `EntranceCoordinator`: add-account, one-off code, bootstrap,
/// create team/family, homeless invitations, opening spinner/error, and browser SSO handoff.
public struct EntryOverlayView: View {
  @ObservedObject var core: AppCore
  @ObservedObject var entrance: EntranceCoordinator

  public init(core: AppCore) {
    self.core = core
    self.entrance = core.entrance
  }

  public var body: some View {
    switch entrance.view {
    case .none:
      EmptyView()
    case .addAccount:
      AddAccountSheetView(core: core)
    case .code:
      CodeRedeemView(core: core)
    case .bootstrap(let token):
      FirstRunBootstrapView(core: core, initialToken: token)
    case .create:
      CreateTeamView(core: core)
    case .homeless:
      HomelessView(core: core)
    case .opening(let name, let home, let failed):
      OpeningTeamView(core: core, name: name, home: home, failed: failed)
    case .browser:
      BrowserSSOView(core: core)
    }
  }
}

// MARK: - Add Account

private struct AddAccountSheetView: View {
  @ObservedObject var core: AppCore
  @State private var options: SignInOptions?
  @State private var loadError: SignInProblem?
  @State private var loading = true

  var body: some View {
    let copy = core.copy
    let email = core.store.session?.me.email ?? ""
    VStack(spacing: 0) {
      NessieTopBar(copy.signIn("signIn.addTitle"), leading: .close { core.entrance.close() })
      NessieScreen(surface: .grouped) {
        NessiePageHeader(copy.signIn("signIn.addTitle"), subtitle: copy.signIn("signIn.addLede", ["email": email]))
        ProviderSectionView(
          core: core, options: options, loading: loading, loadError: loadError, intent: .addAccount,
          onReload: { Task { await load() } }
        )
      }
    }
    .task { await load() }
  }

  private func load() async {
    loading = true
    loadError = nil
    switch await core.signInFlow.loadProviders() {
    case .success(let opts): options = opts
    case .failure(let err): loadError = err
    }
    loading = false
  }
}

// MARK: - One-Off Code Redeem

private struct CodeRedeemView: View {
  @ObservedObject var core: AppCore
  @State private var raw = ""
  @State private var busy = false
  @State private var errorText: String?

  var body: some View {
    let copy = core.copy
    VStack(spacing: 0) {
      NessieTopBar(copy.signIn("code.title"), leading: busy ? .none : .close { core.entrance.close() })
      NessieScreen(surface: .grouped) {
        NessiePageHeader(copy.signIn("code.title"), subtitle: copy.signIn("code.detail"))
        VStack(spacing: NessieSpace.s16) {
          NessieFormField(copy.signIn("code.title"), isRequired: true, error: errorText) {
            NessieTextField(
              copy.signIn("code.title"),
              text: Binding(get: { raw }, set: { raw = $0; errorText = nil }),
              isSecure: true,
              hasError: errorText != nil
            )
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .textContentType(.oneTimeCode)
            .disabled(busy)
          }
        }
        .nessiePageMargin()
      }
      .nessieBottomBar {
        NessieButton(
          copy.signIn("code.signIn"),
          variant: .primary,
          fullWidth: true,
          isLoading: busy,
          action: { Task { await submit() } }
        )
        .disabled(raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
      }
    }
  }

  private func submit() async {
    guard !busy else { return }
    guard let token = Self.extractDebugToken(raw, expectedOrigin: core.config.adminOrigin) else {
      errorText = core.copy.signIn("code.refused")
      return
    }
    busy = true
    errorText = nil
    let outcome = await core.store.redeemCode(token)
    busy = false
    if case .signedIn = outcome { return }
    let problem = SignInFlow.problemFromOutcome(outcome)
    errorText = problem.reason == "failed"
      ? core.copy.signIn("code.refused")
      : SignInFlow.problemText(problem, copy: core.copy)
  }

  static func extractDebugToken(_ input: String, expectedOrigin: String) -> String? {
    let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, trimmed.count <= 2048 else { return nil }
    var token = trimmed
    if trimmed.hasPrefix("{") {
      let parsed = JSONValue.decode(trimmed)
      guard case .object(let map) = parsed, map.count == 2,
            let urlStr = map["url"]?.stringValue,
            let tok = map["token"]?.stringValue,
            let url = URL(string: urlStr),
            let expected = URL(string: expectedOrigin),
            url.scheme?.lowercased() == expected.scheme?.lowercased(),
            url.host?.lowercased() == expected.host?.lowercased(),
            url.port == expected.port,
            (url.path.isEmpty || url.path == "/"),
            url.query == nil, url.fragment == nil, url.user == nil, url.password == nil else {
        return nil
      }
      token = tok
    }
    guard token.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil else { return nil }
    return token
  }
}

// MARK: - First-Run Bootstrap

private struct FirstRunBootstrapView: View {
  @ObservedObject var core: AppCore
  @State private var email = ""
  @State private var displayName = ""
  @State private var password = ""
  @State private var token: String
  @State private var busy = false
  @State private var errorText: String?

  init(core: AppCore, initialToken: String) {
    self.core = core
    self._token = State(initialValue: initialToken)
  }

  var body: some View {
    let copy = core.copy
    VStack(spacing: 0) {
      NessieTopBar(copy.signIn("firstRun.eyebrow"), leading: busy ? .none : .close { core.entrance.close() })
      NessieScreen(surface: .grouped) {
        NessiePageHeader(copy.signIn("firstRun.title"), subtitle: copy.signIn("firstRun.detail"))
        if let err = errorText { NessieErrorState(err, layout: .inline) }
        VStack(spacing: NessieSpace.s16) {
          NessieFormField(copy.signIn("firstRun.email"), isRequired: true) {
            NessieTextField(copy.signIn("firstRun.email"), text: $email)
              .keyboardType(.emailAddress)
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
          }
          NessieFormField(copy.signIn("firstRun.displayName"), isRequired: true) {
            NessieTextField(copy.signIn("firstRun.displayName"), text: $displayName)
          }
          NessieFormField(copy.signIn("firstRun.password"), isRequired: true) {
            NessieTextField(copy.signIn("firstRun.password"), text: $password, isSecure: true)
          }
          NessieFormField(copy.signIn("firstRun.token"), isRequired: true) {
            NessieTextField(copy.signIn("firstRun.token"), text: $token)
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
          }
        }
        .nessiePageMargin()
      }
      .nessieBottomBar {
        NessieButton(
          copy.signIn("firstRun.create"), variant: .primary, fullWidth: true, isLoading: busy,
          action: { Task { await submit() } }
        )
        .disabled(busy)
      }
    }
  }

  private func submit() async {
    let copy = core.copy
    let cleanEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanName = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanToken = token.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanEmail.isEmpty, cleanEmail.contains("@"), !cleanName.isEmpty, !cleanToken.isEmpty,
          password.count >= 8 else {
      errorText = copy.signIn(password.count < 8 ? "firstRun.passwordShort" : "firstRun.required")
      return
    }
    busy = true
    errorText = nil
    let outcome = await core.store.bootstrap(
      token: cleanToken, displayName: cleanName, email: cleanEmail, password: password
    )
    busy = false
    if case .signedIn = outcome { return }
    if case .refused(let code) = outcome {
      if code == "TOKEN_INVALID" { errorText = copy.signIn("firstRun.tokenRefused"); return }
      if code == "BOOTSTRAP_DISABLED" { errorText = copy.signIn("firstRun.done"); return }
    }
    errorText = SignInFlow.problemText(SignInFlow.problemFromOutcome(outcome), copy: copy)
  }
}

// MARK: - Create Team / Organisation / Family

private struct CreateTeamView: View {
  @ObservedObject var core: AppCore
  @State private var kind: CreateTeamDraft.Kind
  @State private var name = ""
  @State private var slug = ""
  @State private var region = "US"
  @State private var busy = false
  @State private var errorText: String?

  init(core: AppCore) {
    self.core = core
    self._kind = State(initialValue: core.config.isFamily ? .family : .organisation)
  }

  var body: some View {
    let copy = core.copy
    VStack(spacing: 0) {
      NessieTopBar(
        copy.signIn("create.title.\(kind.rawValue)"),
        leading: busy ? .none : .close { core.entrance.close() }
      )
      NessieScreen(surface: .grouped) {
        if let err = errorText { NessieErrorState(err, layout: .inline) }
        VStack(spacing: NessieSpace.s16) {
          if !core.config.isFamily {
            NessieFormField(copy.signIn("create.what")) {
              NessieSelect(
                copy.signIn("create.what"),
                selection: $kind,
                options: [
                  NessieOption(.organisation, copy.signIn("create.newOrganisation")),
                  NessieOption(.team, copy.signIn("create.inThisOrganisation")),
                ]
              )
            }
          }
          NessieFormField(
            copy.signIn(kind == .family ? "create.familyName" : "create.name"), isRequired: true
          ) {
            NessieTextField(copy.signIn("create.example.\(kind.rawValue)"), text: $name)
              .disabled(busy)
          }
          if kind != .family {
            NessieFormField(copy.signIn("address.label"), help: copy.signIn("address.explanation")) {
              NessieTextField(copy.signIn("address.example.\(kind.rawValue)"), text: $slug)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .disabled(busy)
            }
          }
          if kind == .organisation {
            NessieFormField(copy.signIn("region.title")) {
              NessieSelect(
                copy.signIn("region.title"),
                selection: $region,
                options: [
                  NessieOption("US", "United States · USD"),
                  NessieOption("EU", "European Union · EUR"),
                  NessieOption("GB", "United Kingdom · GBP"),
                ]
              )
            }
          }
          Text(copy.signIn("create.explanation.\(kind.rawValue)"))
            .nessieText(.footnote, .inkSubtle)
        }
        .nessiePageMargin()
      }
      .nessieBottomBar {
        NessieButton(
          copy.signIn("create.submit.\(kind.rawValue)"), variant: .primary, fullWidth: true, isLoading: busy,
          action: { Task { await submit() } }
        )
        .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
      }
    }
  }

  private func submit() async {
    guard !busy else { return }
    busy = true
    errorText = nil
    let cleanSlug = slug.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let draft = CreateTeamDraft(
      kind: kind, name: name, slug: cleanSlug.isEmpty ? nil : cleanSlug,
      billingRegion: kind == .organisation ? region : nil
    )
    do {
      try await core.entrance.createTeam(draft: draft)
    } catch {
      errorText = core.copy.signIn("entry.unavailable")
    }
    busy = false
  }
}

// MARK: - Homeless, Opening, Browser SSO

private struct HomelessView: View {
  @ObservedObject var core: AppCore
  @State private var busyInvite: String?
  @State private var errorText: String?

  var body: some View {
    let copy = core.copy
    let me = core.store.session?.me
    let invites = me.map { EntranceCoordinator.invitations(from: $0, scope: core.config.teamInterface) } ?? []
    NessieScreen(surface: .grouped) {
      NessiePageHeader(
        copy.signIn(core.config.isFamily ? "entry.noTeam.family" : "entry.noTeam.work"),
        subtitle: copy.signIn("entry.noTeamDetail")
      )
      if let err = errorText { NessieErrorState(err, layout: .inline) }
      if !invites.isEmpty {
        NessieSection(copy.signIn("invitations.title")) {
          ForEach(invites) { invite in
            VStack(alignment: .leading, spacing: NessieSpace.s8) {
              NessieListRow(
                invite.label,
                subtitle: invite.invitedBy.map { copy.signIn("invitations.invitedBy", ["name": $0]) }
              )
              NessieButtonRow {
                NessieButton(
                  copy.signIn("invitations.accept"), variant: .primary, size: .compact,
                  isLoading: busyInvite == invite.inviteID,
                  action: { Task { await handleInvite(invite, accept: true) } }
                )
                NessieButton(
                  copy.signIn("invitations.decline"), size: .compact,
                  action: { Task { await handleInvite(invite, accept: false) } }
                )
              }
              .nessiePageMargin()
              .padding(.bottom, NessieSpace.s8)
            }
          }
        }
      }
      VStack(spacing: NessieSpace.s8) {
        if me?.providerType == "uoa" {
          NessieButton(
            copy.signIn(core.config.isFamily ? "create.title.family" : "create.title.organisation"),
            variant: invites.isEmpty ? .primary : .secondary,
            fullWidth: true,
            action: { core.entrance.openCreate() }
          )
        }
        NessieButton(copy.signIn("entry.otherAccount"), fullWidth: true) { core.entrance.openAddAccount() }
        NessieButton(copy.signIn("entry.signOut"), variant: .plain, fullWidth: true) {
          Task { await core.signOut() }
        }
      }
      .nessiePageMargin()
    }
    .task { await core.store.refreshMe() }
  }

  private func handleInvite(_ invite: PendingInvitation, accept: Bool) async {
    busyInvite = invite.inviteID
    errorText = nil
    do {
      if accept { try await core.entrance.accept(invitation: invite) }
      else { try await core.entrance.decline(invitation: invite) }
    } catch {
      errorText = core.copy.signIn(accept ? "invitations.acceptFailed" : "invitations.declineFailed")
    }
    busyInvite = nil
  }
}

private struct OpeningTeamView: View {
  @ObservedObject var core: AppCore
  let name: String?
  let home: Bool
  let failed: Bool

  var body: some View {
    let copy = core.copy
    VStack(spacing: 0) {
      if failed {
        NessieTopBar(name ?? copy.signIn("teams.team"), leading: home ? .none : .close { core.entrance.close() })
      }
      NessieScreen(surface: .grouped) {
        if !failed {
          NessieSpinner(name.map { copy.signIn("entry.opening", ["name": $0]) })
            .padding(.top, NessieSpace.s40)
        } else {
          NessieErrorState(copy.signIn("entry.unavailable"), retry: { core.entrance.retryOpening() })
          if home {
            VStack(spacing: NessieSpace.s8) {
              NessieButton(copy.signIn("entry.otherAccount"), fullWidth: true) { core.entrance.openAddAccount() }
              NessieButton(copy.signIn("entry.signOut"), variant: .plain, fullWidth: true) {
                Task { await core.signOut() }
              }
            }
            .nessiePageMargin()
          }
        }
      }
    }
  }
}

private struct BrowserSSOView: View {
  @ObservedObject var core: AppCore
  @State private var busy = false
  @State private var problem: SignInProblem?

  var body: some View {
    let copy = core.copy
    VStack(spacing: 0) {
      NessieTopBar(copy.signIn("signIn.signIn"), leading: .close { core.entrance.close() })
      NessieScreen(surface: .grouped) {
        NessiePageHeader(copy.signIn("signIn.signIn"), subtitle: copy.signIn("entry.needsBrowser"))
        if let problem {
          let msg = (problem.reason == "offline" || problem.reason == "limited")
            ? SignInFlow.problemText(problem, copy: copy) : copy.signIn("entry.browserFailed")
          NessieErrorState(msg, layout: .inline)
        }
        NessieButton(
          copy.signIn("entry.openBrowser"), variant: .primary, fullWidth: true, isLoading: busy,
          action: {
            Task {
              busy = true
              problem = await core.entrance.continueInBrowser()
              busy = false
            }
          }
        )
        .nessiePageMargin()
      }
    }
  }
}
