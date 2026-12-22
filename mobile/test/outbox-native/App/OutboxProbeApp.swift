import NessieUI
import SwiftUI
import UIKit

/// The real Outbox screens in the real host controller, under the bar the shell gives them. Only the
/// grant and the server (server.mjs) are fixtures.
@main
final class OutboxProbeApp: UIResponder, UIApplicationDelegate {
  var window: UIWindow?
  private let stack = ShellStack()
  private let palette = ChatPalette()
  /// The pages of one sign-in share its drafts, as they do in the shell.
  private lazy var session = ChatAPI(
    ["owner": "probe", "path": "/channels-home", "userId": "me", "teamId": "team", "organizationId": "org",
      "generation": "probe", "token": "probe"],
    environment["OUTBOX_ORIGIN"] ?? "http://127.0.0.1:6531", drafts: nil)

  private var environment: [String: String] { ProcessInfo.processInfo.environment }

  func application(
    _ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    let dark = environment["OUTBOX_APPEARANCE"] == "dark"
    palette.values = dark
      ? ["rail": "#242424", "railInk": "#f5f5f5", "surface": "#1b1b1b", "text": "#f2f2f2", "textMuted": "#a8a8a8",
        "list": "#242424", "ink": "#f2f2f2", "accent": "#c9a5e8", "onAccent": "#1b1b1b", "divider": "#3a3a3a"]
      : ["rail": "#2e1132", "railInk": "#fbf0fd", "surface": "#ffffff", "text": "#1d1c1d", "textMuted": "#616061",
        "list": "#ffffff", "ink": "#1d1c1d", "accent": "#5b2a68", "onAccent": "#ffffff", "divider": "#dddddd"]
    palette.values["clearance"] = "0"
    palette.values["language"] = "en-GB"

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

    open("/comms/outbox?view=to_review", animated: false)
    if let path = environment["OUTBOX_PATH"] { open(path, animated: false) }
    let window = UIWindow(frame: UIScreen.main.bounds)
    window.rootViewController = stack
    window.makeKeyAndVisible()
    self.window = window
    return true
  }

  private func open(_ path: String, animated: Bool = true) {
    guard let api = session?.childPage(path) else { return }
    let screen = ChatScreenController(api: api, path: path, ledgerKey: nil, titleHint: nil, palette: palette) {
      [weak self] _, action, target in
      if action == "navigate" { self?.replace(target) }
    }
    screen.setUncovered(true)
    stack.pushViewController(screen, animated: animated)
  }

  /// The same page with other words in its address takes the place of the one on screen, as in the shell.
  private func replace(_ path: String) {
    let page = { (address: String) in address.components(separatedBy: "?")[0] }
    let shown = (stack.topViewController as? ChatScreenController)?.path ?? ""
    let message = page(path).hasPrefix("/comms/outbox/") && page(shown).hasPrefix("/comms/outbox/")
    if page(path) == page(shown) || message { stack.popViewController(animated: false) }
    if page(path) == "/comms/outbox" { stack.popToRootViewController(animated: false) } else { open(path) }
  }
}

/// In the shell the status bar is React Native's, light over the dark rail of both themes here.
private final class ShellStack: UINavigationController {
  override var childForStatusBarStyle: UIViewController? { nil }
  override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
}

/// A2UI's renderer is not part of this app, and no page here shows its cards.
struct BasicChatSurface {
  let id = ""
  init?(_ envelope: ChatValue) { return nil }
}

struct BasicChatCard: View {
  let surface: BasicChatSurface
  let openInWeb: (() -> Void)?
  var body: some View { EmptyView() }
}
