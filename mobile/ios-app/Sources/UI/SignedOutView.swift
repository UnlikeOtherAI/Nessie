import NessieUI
import SafariServices
import SwiftUI

/// Front door when signed out, restoring, or offline — 100% `NessieUI` components matching
/// `mobile/src/core/sign-in/screens/SignedOutScreen.tsx` + `ProviderButtons.tsx` + `PasswordForm.tsx`.
public struct SignedOutView: View {
  @ObservedObject var core: AppCore
  @ObservedObject var store: SessionStore
  @ObservedObject var flow: SignInFlow

  @State private var options: SignInOptions?
  @State private var loadError: SignInProblem?
  @State private var loadingProviders = true
  @State private var existingAccounts: [SignedInAccount] = []
  @State private var accountBusy = false
  @State private var accountError: String?
  @State private var showingGuides = false

  public init(core: AppCore) {
    self.core = core
    self.store = core.store
    self.flow = core.signInFlow
  }

  public var body: some View {
    let copy = core.copy
    NessieScreen(surface: .grouped) {
      switch store.state {
      case .restoring:
        NessieSpinner()
          .padding(.top, NessieSpace.s40)
      case .unavailable:
        NessieErrorState(
          copy.nav("session.unavailableDetail"),
          title: copy.nav("session.unavailable", ["app": core.config.appName]),
          retry: { store.retryNow() }
        )
      default:
        signedOutBody
      }
    }
    .sheet(isPresented: $showingGuides) {
      if let url = URL(string: core.config.guidesURL) {
        SafariSheetView(url: url)
      }
    }
    .task {
      await loadInitialData()
    }
  }

  @ViewBuilder private var signedOutBody: some View {
    let copy = core.copy
    if core.config.isFamily {
      Image("SplashMark")
        .resizable()
        .scaledToFit()
        .frame(width: 69, height: 72)
        .nessiePageMargin()
        .padding(.top, NessieSpace.s24)
    }

    NessiePageHeader(
      copy.signIn(core.config.isFamily ? "headline.family" : "headline.work"),
      eyebrow: core.config.appName
    )

    if let reason = core.entrance.signedOutReason(for: store.state), !reason.isEmpty {
      NessieErrorState(reason, layout: .inline)
    }

    ProviderSectionView(
      core: core,
      options: options,
      loading: loadingProviders,
      loadError: loadError,
      intent: core.entrance.currentSignInIntent(),
      onReload: { Task { await reloadProviders() } },
      onFirstRun: { _ = core.entrance.enterAddress("/bootstrap") }
    )

    if !existingAccounts.isEmpty {
      NessieSection(copy.signIn("signIn.accounts")) {
        ForEach(existingAccounts, id: \.slot) { account in
          let label = account.displayName ?? account.email
          NessieListRow(
            label,
            subtitle: copy.signIn("signIn.continueAs", ["email": account.email]),
            accessory: .chevron,
            action: accountBusy ? nil : { Task { await continueAs(account) } }
          )
        }
      }
      if let err = accountError {
        NessieErrorState(err, layout: .inline)
      }
    }

    VStack(spacing: NessieSpace.s16) {
      NessieFormField(copy.signIn("signIn.language")) {
        NessieSelect(
          copy.signIn("signIn.language"),
          selection: Binding(
            get: { copy.currentLocale },
            set: { core.accessAnnouncements.stageLanguageOnSignOut($0) }
          ),
          options: Self.languageOptions(isFamily: core.config.isFamily)
        )
      }

      NessieButton(copy.signIn("code.title"), variant: .plain) {
        core.entrance.openCode()
      }

      if !core.config.isFamily {
        NessieButton(copy.signIn("signIn.documentation"), variant: .plain) {
          showingGuides = true
        }
      }
    }
    .nessiePageMargin()
    .padding(.top, NessieSpace.s8)
  }

  private func loadInitialData() async {
    await reloadProviders()
    existingAccounts = await store.accounts()
  }

  private func reloadProviders() async {
    loadingProviders = true
    loadError = nil
    switch await flow.loadProviders() {
    case .success(let opts): options = opts
    case .failure(let err): loadError = err
    }
    loadingProviders = false
  }

  private func continueAs(_ account: SignedInAccount) async {
    accountBusy = true
    accountError = nil
    let outcome = await store.switchAccount(slot: account.slot)
    if case .signedIn = outcome {
      accountBusy = false
      return
    }
    accountError = core.copy.signIn("signIn.continueFailed", ["email": account.email])
    accountBusy = false
  }

  private static func languageOptions(isFamily: Bool) -> [NessieOption<String>] {
    let all: [(String, String)] = [
      ("en-GB", "English (UK)"), ("en-US", "English (US)"),
      ("cs", "Čeština"), ("de", "Deutsch"), ("es", "Español"), ("fr", "Français"), ("it", "Italiano"),
    ]
    let list = isFamily ? all.filter { ["en-GB", "en-US", "cs"].contains($0.0) } : all
    return list.map { NessieOption($0.0, $0.1) }
  }
}

/// Reusable OAuth provider buttons + optional local password form shared by `SignedOutView` and `AddAccountView`.
public struct ProviderSectionView: View {
  @ObservedObject var core: AppCore
  @ObservedObject var flow: SignInFlow
  let options: SignInOptions?
  let loading: Bool
  let loadError: SignInProblem?
  let intent: SignInIntent
  let onReload: () -> Void
  let onFirstRun: (() -> Void)?

  @State private var email = ""
  @State private var password = ""
  @State private var showPasswordForm = false

  public init(
    core: AppCore, options: SignInOptions?, loading: Bool, loadError: SignInProblem?,
    intent: SignInIntent, onReload: @escaping () -> Void, onFirstRun: (() -> Void)? = nil
  ) {
    self.core = core
    self.flow = core.signInFlow
    self.options = options
    self.loading = loading
    self.loadError = loadError
    self.intent = intent
    self.onReload = onReload
    self.onFirstRun = onFirstRun
  }

  public var body: some View {
    let copy = core.copy
    VStack(spacing: NessieSpace.s12) {
      if let problem = flow.problem, problem.reason != "cancelled" {
        NessieErrorState(SignInFlow.problemText(problem, copy: copy), layout: .inline)
      }
      if loading {
        NessieSpinner()
      } else if let err = loadError {
        NessieErrorState(SignInFlow.problemText(err, copy: copy), retry: onReload)
      } else if let options {
        if options.firstRun, let onFirstRun {
          NessieButton(copy.signIn("firstRun.open"), variant: .primary, fullWidth: true, action: onFirstRun)
        }
        ForEach(Array(options.providers.enumerated()), id: \.element.id) { idx, provider in
          let title = provider.label.isEmpty ? copy.signIn("signIn.signIn") : provider.label
          NessieButton(
            title,
            variant: idx == 0 ? .primary : .secondary,
            fullWidth: true,
            isLoading: flow.busyProvider == provider.providerID,
            action: { Task { await flow.start(providerID: provider.providerID, intent: intent) } }
          )
          .disabled(flow.busyProvider != nil)
        }
        if let pwProvider = options.passwordProvider {
          passwordBlock(providerID: pwProvider, primary: options.providers.isEmpty)
        }
      }
    }
    .nessiePageMargin()
  }

  @ViewBuilder private func passwordBlock(providerID: String, primary: Bool) -> some View {
    let copy = core.copy
    if primary || showPasswordForm {
      VStack(spacing: NessieSpace.s12) {
        NessieFormField(copy.signIn("password.email"), isRequired: true) {
          NessieTextField(copy.signIn("password.email"), text: $email)
            .keyboardType(.emailAddress)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
        }
        NessieFormField(copy.signIn("password.password"), isRequired: true) {
          NessieTextField(copy.signIn("password.password"), text: $password, isSecure: true)
        }
        NessieButton(
          copy.signIn("signIn.signIn"),
          variant: primary ? .primary : .secondary,
          fullWidth: true,
          isLoading: flow.busyProvider == providerID,
          action: {
            Task {
              await flow.signInWithPassword(providerID: providerID, email: email, password: password, intent: intent)
            }
          }
        )
        .disabled(flow.busyProvider != nil || email.trimmingCharacters(in: .whitespaces).isEmpty || password.isEmpty)
      }
    } else {
      NessieButton(copy.signIn("password.toggle"), variant: .plain) {
        showPasswordForm = true
      }
    }
  }
}

private struct SafariSheetView: UIViewControllerRepresentable {
  let url: URL
  func makeUIViewController(context: Context) -> SFSafariViewController { SFSafariViewController(url: url) }
  func updateUIViewController(_ uiViewController: SFSafariViewController, context: Context) {}
}
