import NessieUI
import SwiftUI
import UIKit

/// The real Nessie Family screens in the real host controller, under the bar the shell gives them.
/// The grant comes from the run (`FAMILY_*`), and the server is the example one (server.mjs) or a
/// running Nessie. An address the app does not draw is the page's own screen in the shell; here it
/// is a screen that names the address, so a walkthrough can see where a row leads.
@main
final class FamilyProbeApp: UIResponder, UIApplicationDelegate {}

/// The app's one window. iOS starts an app only through a scene, so the window is made here
/// (the project names this class in the app's scene manifest).
final class FamilyProbeScene: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  private let stack = ShellStack()
  private let palette = ChatPalette()
  private lazy var session = ChatAPI(
    ["owner": "probe", "path": "/family", "userId": environment["FAMILY_USER"] ?? "sarah",
      "teamId": environment["FAMILY_TEAM"] ?? "team", "organizationId": environment["FAMILY_ORG"] ?? "org",
      "generation": "probe", "token": environment["FAMILY_TOKEN"] ?? "parent",
      "teams": environment["FAMILY_TEAMS"] ?? "[]"],
    environment["FAMILY_ORIGIN"] ?? "http://127.0.0.1:6533", drafts: nil)

  private var environment: [String: String] { ProcessInfo.processInfo.environment }

  func scene(_ scene: UIScene, willConnectTo _: UISceneSession, options _: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let dark = environment["FAMILY_APPEARANCE"] == "dark"
    palette.values = dark
      ? ["rail": "#242424", "railInk": "#f5f5f5", "surface": "#1b1b1b", "text": "#f2f2f2", "textMuted": "#a8a8a8",
        "list": "#242424", "ink": "#f2f2f2", "accent": "#c9a5e8", "onAccent": "#1b1b1b", "divider": "#3a3a3a"]
      : ["rail": "#2e1132", "railInk": "#fbf0fd", "surface": "#ffffff", "text": "#1d1c1d", "textMuted": "#616061",
        "list": "#ffffff", "ink": "#1d1c1d", "accent": "#5b2a68", "onAccent": "#ffffff", "divider": "#dddddd"]
    palette.values["clearance"] = "0"
    palette.values["language"] = environment["FAMILY_LANGUAGE"] ?? "en-GB"

    let appearance = UINavigationBarAppearance()
    appearance.configureWithOpaqueBackground()
    appearance.backgroundColor = UIColor(palette.rail)
    appearance.shadowColor = .clear
    appearance.titleTextAttributes = [.foregroundColor: UIColor(palette.railInk)]
    stack.navigationBar.standardAppearance = appearance
    stack.navigationBar.scrollEdgeAppearance = appearance
    stack.navigationBar.compactAppearance = appearance
    stack.navigationBar.tintColor = UIColor(palette.railInk)
    stack.navigationBar.overrideUserInterfaceStyle = palette.railScheme == .dark ? .dark : .light
    stack.overrideUserInterfaceStyle = dark ? .dark : .light

    open(environment["FAMILY_PATH"] ?? "/family/lists", animated: false)
    let window = UIWindow(windowScene: scene)
    window.rootViewController = stack
    window.makeKeyAndVisible()
    self.window = window
  }

  private func open(_ path: String, animated: Bool = true) {
    guard FamilyRoute(path: path) != nil, let api = session?.childPage(path) else {
      return stack.pushViewController(PageScreen(path: path), animated: animated)
    }
    let screen = ChatScreenController(
      api: api, path: path, ledgerKey: nil, titleHint: nil, palette: palette,
      action: { [weak self] _, action, target in self?.perform(action, target) })
    screen.setUncovered(true)
    stack.pushViewController(screen, animated: animated)
  }

  /// What the page does with a native screen's action, as far as a walkthrough needs it.
  private func perform(_ action: String, _ target: String) {
    let shown = stack.topViewController as? ChatScreenController
    switch action {
    case "navigate":
      // The same screen with other words in its address stays where it is, as in the shell.
      if let shown, ChatPath.pathname(shown.path) == ChatPath.pathname(target) {
        shown.navigateInPlace(target)
      } else {
        open(target)
      }
    case "back":
      stack.popViewController(animated: true)
    case "present-web":
      stack.pushViewController(PageScreen(path: target.isEmpty ? shown?.path ?? "" : target), animated: true)
    default:
      break
    }
  }
}

/// Stands for a screen the page draws itself.
private final class PageScreen: UIHostingController<AnyView> {
  init(path: String) {
    super.init(rootView: AnyView(
      VStack(spacing: 12) {
        Text("The page's own screen")
        Text(path).font(.footnote.monospaced()).accessibilityIdentifier("page-screen-path")
      }
      .padding()))
    navigationItem.title = "Page"
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) { fatalError("init(coder:) is not supported") }
}

/// In the shell the status bar is React Native's, light over the dark rail of both themes here.
private final class ShellStack: UINavigationController {
  override var childForStatusBarStyle: UIViewController? { nil }
  override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
}
