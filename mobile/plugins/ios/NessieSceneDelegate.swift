internal import NessieImmersive
import NessieKelpieHost

// A single React root owns the main document and UOA session across scene reconnections.
@MainActor
final class NessieSceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  private var hingeInteraction: UIInteraction?
  private var isInnerDisplay = false

  @available(iOS 27.0, *)
  func supportedInterfaceOrientations(for windowScene: UIWindowScene) -> UIInterfaceOrientationMask {
    if windowScene.traitCollection.userInterfaceIdiom == .pad { return .all }
    return isInnerDisplay ? .allButUpsideDown : .portrait
  }

  func scene(
    _ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard session.role == .windowApplication, let scene = scene as? UIWindowScene,
          let delegate = UIApplication.shared.delegate as? AppDelegate else { return }
    let window: UIWindow
    if let existing = delegate.window {
      window = existing
      window.windowScene = scene
    } else {
      guard let factory = delegate.reactNativeFactory else { return }
      window = UIWindow(windowScene: scene)
      var launchOptions = delegate.nessieLaunchOptions ?? [:]
      if let context = connectionOptions.urlContexts.first {
        launchOptions[.url] = context.url
        launchOptions[.sourceApplication] = context.options.sourceApplication
        launchOptions[.annotation] = context.options.annotation
      }
      if let activity = connectionOptions.userActivities.first {
        launchOptions[.userActivityDictionary] = [
          "UIApplicationLaunchOptionsUserActivityTypeKey": activity.activityType,
          "UIApplicationLaunchOptionsUserActivityKey": activity
        ]
      }
      delegate.window = window
      factory.startReactNative(withModuleName: "main", in: window, launchOptions: launchOptions)
      delegate.nessieLaunchOptions = nil
    }
    self.window = window
    if #available(iOS 27.1, *), scene.traitCollection.userInterfaceIdiom == .phone {
      observeHinge(in: window)
    }
    window.makeKeyAndVisible()
    NessieKelpieIOSHost.shared.connectMain(window)
  }

  func sceneDidDisconnect(_ scene: UIScene) {
    guard let window else { return }
    if let hingeInteraction { window.removeInteraction(hingeInteraction) }
    hingeInteraction = nil
    isInnerDisplay = false
    NessieImmersiveModule.setDuoWindow(nil)
    NessieKelpieIOSHost.shared.disconnectMain(window)
    window.isHidden = true
    self.window = nil
  }

  @available(iOS 27.1, *)
  private func observeHinge(in window: UIWindow) {
    // Only a phone scene with an open hinge can use the inner-display mask.
    let interaction = UIHingeInteraction { [weak self, weak window] _, update in
      guard let self, let window else { return }
      NessieImmersiveModule.setDuoWindow(update.hinge == nil ? nil : window)
      let isInnerDisplay = update.hinge?.status == .partiallyOpen || update.hinge?.status == .fullyOpen
      guard self.isInnerDisplay != isInnerDisplay else { return }
      self.isInnerDisplay = isInnerDisplay
      window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
    }
    hingeInteraction = interaction
    window.addInteraction(interaction)
  }

  func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
    guard let delegate = UIApplication.shared.delegate as? AppDelegate else { return }
    for context in contexts {
      var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
      options[.sourceApplication] = context.options.sourceApplication
      options[.annotation] = context.options.annotation
      _ = delegate.application(UIApplication.shared, open: context.url, options: options)
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    guard let delegate = UIApplication.shared.delegate as? AppDelegate else { return }
    _ = delegate.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }

  func sceneDidBecomeActive(_ scene: UIScene) {
    (UIApplication.shared.delegate as? AppDelegate)?.applicationDidBecomeActive(UIApplication.shared)
  }
  func sceneWillResignActive(_ scene: UIScene) {
    (UIApplication.shared.delegate as? AppDelegate)?.applicationWillResignActive(UIApplication.shared)
  }
  func sceneWillEnterForeground(_ scene: UIScene) {
    (UIApplication.shared.delegate as? AppDelegate)?.applicationWillEnterForeground(UIApplication.shared)
  }
  func sceneDidEnterBackground(_ scene: UIScene) {
    (UIApplication.shared.delegate as? AppDelegate)?.applicationDidEnterBackground(UIApplication.shared)
  }
}
