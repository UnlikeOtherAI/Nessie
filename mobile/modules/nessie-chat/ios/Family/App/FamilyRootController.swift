import Combine
import NessieUI
import SwiftUI
import UIKit

/// The whole Nessie Family app: the sign-in screen until someone is signed in, then the family's
/// own screens. Nothing here is a web page; signing in opens the system's sign-in sheet and
/// comes straight back.
@MainActor
final class FamilyRootController: UIViewController {
  let session: FamilySession
  private let palette = ChatPalette()
  private var content: UIViewController?
  private var shellKey = ""
  private var watching: Set<AnyCancellable> = []
  /// A link or a push that arrived before anyone was signed in.
  private var waitingAddress: String?
  private var device: FamilyDevice?

  init(endpoint: URL, store: FamilyCredentialStore? = nil, privateSheet: Bool = false) {
    session = FamilySession(endpoint: endpoint, store: store, privateSheet: privateSheet)
    super.init(nibName: nil, bundle: nil)
  }

  @MainActor required dynamic init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  override func viewDidLoad() {
    super.viewDidLoad()
    paint()
    session.$phase.combineLatest(session.$api).receive(on: DispatchQueue.main)
      .sink { [weak self] _ in self?.render() }.store(in: &watching)
    session.$account.dropFirst().receive(on: DispatchQueue.main)
      .sink { [weak self] _ in self?.paint() }.store(in: &watching)
    NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)
      .sink { [weak self] _ in self?.session.returned() }.store(in: &watching)
    render()
    Task { await session.start() }
  }

  override func traitCollectionDidChange(_ previous: UITraitCollection?) {
    super.traitCollectionDidChange(previous)
    if previous?.userInterfaceStyle != traitCollection.userInterfaceStyle { paint() }
  }

  override var childForStatusBarStyle: UIViewController? { nil }
  override var preferredStatusBarStyle: UIStatusBarStyle {
    palette.contentScheme == .dark ? .lightContent : .darkContent
  }

  /// A link, a push or a shortcut asks for a family address.
  func open(_ address: String) {
    guard let shell = content as? FamilyShellController else {
      waitingAddress = address
      return
    }
    shell.open(address)
  }

  /// The device's push address, from the system. It is registered for whoever is signed in.
  func register(device: FamilyDevice?) {
    self.device = device
    registerDevice()
  }

  private func registerDevice() {
    guard let device, let api = session.api, session.phase == .signedIn else { return }
    Task { await device.register(with: api) }
  }

  /// The language the person chose, or the phone's own; and the paper of who is looking.
  private func paint() {
    let chosen = session.account["user"]["preferences"]["language"].text
    let device = Locale.preferredLanguages.first ?? "en-GB"
    let own = device.hasPrefix("cs") ? "cs" : device.hasPrefix("en-US") ? "en-US" : "en-GB"
    let language = chosen.isEmpty ? own : chosen
    let child = session.viewer.map { $0.presentation != .grownUp } ?? false
    updateChatPalette(palette, FamilyAppearance.values(
      dark: traitCollection.userInterfaceStyle == .dark, child: child, language: language))
    view.backgroundColor = UIColor(palette.surface)
    setNeedsStatusBarAppearanceUpdate()
  }

  private func render() {
    if session.phase == .signedIn, let api = session.api, let viewer = session.viewer {
      // The person, their family, how it is drawn for them and the language it speaks: a change
      // in any of them is a different app.
      let key = [
        api.generation, String(describing: viewer.presentation), viewer.parent ? "parent" : "",
        session.account["user"]["preferences"]["language"].text
      ].joined(separator: "/")
      guard key != shellKey else { return }
      shellKey = key
      paint()
      show(FamilyShellController(session: session, api: api, viewer: viewer, palette: palette))
      registerDevice()
      // A family made a moment ago starts with its first steps.
      if session.takeNewFamily() { open(FamilyRoute.setup) }
      if let address = waitingAddress {
        waitingAddress = nil
        open(address)
      }
      return
    }
    guard shellKey != "signed-out" || content == nil else { return }
    shellKey = "signed-out"
    paint()
    show(UIHostingController(rootView: AnyView(LocalizedChatRoot(
      palette: palette, content: FamilyWelcomeScreen(session: session).familyAppearance(palette)))))
  }

  private func show(_ next: UIViewController) {
    if let content {
      content.willMove(toParent: nil)
      content.view.removeFromSuperview()
      content.removeFromParent()
    }
    addChild(next)
    next.view.frame = view.bounds
    next.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(next.view)
    next.didMove(toParent: self)
    content = next
  }
}

/// What a person sees before the family's screens: the app starting, the one button that signs
/// them in, or the name of a family they are about to make.
struct FamilyWelcomeScreen: View {
  @ObservedObject var session: FamilySession
  @State private var headline = Int.random(in: 1...20)
  @State private var familyName = ""
  @State private var making = false

  var body: some View {
    NessieScreen(surface: .grouped, content: {
      VStack(spacing: NessieSpace.s24) {
        if let mark = FamilyArt.mark {
          mark.resizable().scaledToFit().frame(width: NessieSize.avatarXxl, height: NessieSize.avatarXxl)
            .accessibilityHidden(true)
        }
        NessiePageHeader(
          familyText("signIn.brand"), subtitle: familyText(String(format: "signIn.headlines.%02d", headline)))
        if let problem = session.problem {
          NessieNotice(familyText("app.signIn.problem." + problem.rawValue), tone: .danger)
        }
        switch session.phase {
        case .starting, .signedIn: NessieSpinner(familyText("app.starting"))
        case .signedOut, .signingIn: signIn
        case .naming: naming
        }
      }
      .frame(maxWidth: .infinity)
      .padding(.top, NessieSpace.s40)
      .nessiePageMargin()
    })
    .accessibilityIdentifier("family.welcome")
  }

  @ViewBuilder private var signIn: some View {
    NessieButton(
      familyText("app.signIn.button"), variant: .primary, fullWidth: true, isLoading: session.phase == .signingIn
    ) { Task { await session.signIn() } }
    .accessibilityIdentifier("family.sign-in")
    Text(familyText("app.signIn.note")).nessieText(.footnote, .inkMuted).multilineTextAlignment(.center)
  }

  @ViewBuilder private var naming: some View {
    let name = familyName.trimmingCharacters(in: .whitespacesAndNewlines)
    NessieFormField(familyText("app.naming.label"), help: familyText("app.naming.help")) {
      NessieTextField(familyText("app.naming.placeholder"), text: $familyName)
    }
    NessieButton(
      familyText("app.naming.create"), variant: .primary, fullWidth: true, isLoading: making
    ) {
      guard !name.isEmpty, !making else { return }
      making = true
      Task {
        await session.createFamily(named: name)
        making = false
      }
    }
    .disabled(name.isEmpty)
    NessieLink(familyText("app.naming.otherAccount")) { Task { await session.signOut() } }
  }
}
