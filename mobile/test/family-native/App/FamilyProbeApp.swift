import UIKit

/// The whole Nessie Family app as it ships (`FamilyRootController`: sign-in, the tab bar or the
/// side column, every screen), against the example server (server.mjs) or a running Nessie. The
/// run decides who is already signed in (`FAMILY_CREDENTIAL`), which address opens first
/// (`FAMILY_PATH`) and whether it is drawn dark (`FAMILY_APPEARANCE`).
@main
final class FamilyProbeApp: UIResponder, UIApplicationDelegate {}

/// The app's one window. iOS starts an app only through a scene, so the window is made here
/// (the project names this class in the app's scene manifest).
final class FamilyProbeScene: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(_ scene: UIScene, willConnectTo _: UISceneSession, options _: UIScene.ConnectionOptions) {
    let environment = ProcessInfo.processInfo.environment
    guard let scene = scene as? UIWindowScene,
      let endpoint = URL(string: environment["FAMILY_ORIGIN"] ?? "http://127.0.0.1:6533")
    else { return }
    // The stored sign-in lives for this launch only: a walk never reads or writes the Keychain.
    let held = HeldCredential(environment["FAMILY_CREDENTIAL"])
    let store = FamilyCredentialStore(
      read: { held.value }, write: { held.value = $0 }, clear: { held.value = nil })
    // A sign-in sheet that shares nothing with Safari asks no question before it opens.
    let root = FamilyRootController(endpoint: endpoint, store: store, privateSheet: true)
    if let path = environment["FAMILY_PATH"], !path.isEmpty { root.open(path) }
    let window = UIWindow(windowScene: scene)
    window.overrideUserInterfaceStyle = environment["FAMILY_APPEARANCE"] == "dark" ? .dark : .light
    window.rootViewController = root
    window.makeKeyAndVisible()
    self.window = window
  }
}

private final class HeldCredential {
  var value: String?

  init(_ value: String?) { self.value = value?.isEmpty == false ? value : nil }
}
