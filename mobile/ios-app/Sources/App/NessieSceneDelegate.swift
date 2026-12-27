import Foundation
import NessieImmersive
import NessieKelpieHost
import UIKit

/// Main UIWindowSceneDelegate for the pure-native iOS shell. Connects the single `AppCore`
/// root controller, manages foldable Duo hinge geometry, links `NessieKelpieIOSHost`, and
/// delivers Universal Links, custom URL schemes, and foreground/background transitions.
@MainActor
public final class NessieSceneDelegate: UIResponder, UIWindowSceneDelegate {
  public var window: UIWindow?
  public private(set) var isInnerDisplay = false

  private var hingeInteraction: UIInteraction?
  private var rootController: NessieRootViewController?

  @available(iOS 27.0, *)
  public func supportedInterfaceOrientations(for windowScene: UIWindowScene) -> UIInterfaceOrientationMask {
    if windowScene.traitCollection.userInterfaceIdiom == .pad { return .all }
    return isInnerDisplay ? .allButUpsideDown : .portrait
  }

  public func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard session.role == .windowApplication,
          let windowScene = scene as? UIWindowScene,
          let delegate = UIApplication.shared.delegate as? NessieAppDelegate else { return }

    let window: UIWindow
    if let existing = delegate.window {
      window = existing
      window.windowScene = windowScene
      rootController = existing.rootViewController as? NessieRootViewController
    } else {
      window = UIWindow(windowScene: windowScene)
      let root = NessieRootViewController(core: delegate.core)
      window.rootViewController = root
      delegate.window = window
      rootController = root
    }
    self.window = window

    if #available(iOS 27.1, *), windowScene.traitCollection.userInterfaceIdiom == .phone {
      observeHinge(in: window)
    }

    window.makeKeyAndVisible()
    NessieKelpieIOSHost.shared.connectMain(window)

    for context in connectionOptions.urlContexts {
      delegate.core.receiveURL(context.url)
    }
    for activity in connectionOptions.userActivities {
      if activity.activityType == NSUserActivityTypeBrowsingWeb, let url = activity.webpageURL {
        delegate.core.receiveURL(url)
      }
    }
    if let notification = connectionOptions.notificationResponse {
      delegate.core.receivePush(userInfo: notification.notification.request.content.userInfo)
    }
  }

  public func sceneDidDisconnect(_ scene: UIScene) {
    guard let window else { return }
    if let hingeInteraction { window.removeInteraction(hingeInteraction) }
    hingeInteraction = nil
    isInnerDisplay = false
    NessieDuoDisplay.setDuoWindow(nil)
    NessieKelpieIOSHost.shared.disconnectMain(window)
    window.isHidden = true
    self.window = nil
  }

  public func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    guard let delegate = UIApplication.shared.delegate as? NessieAppDelegate else { return }
    for context in URLContexts {
      delegate.core.receiveURL(context.url)
    }
  }

  public func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    guard userActivity.activityType == NSUserActivityTypeBrowsingWeb,
          let url = userActivity.webpageURL,
          let delegate = UIApplication.shared.delegate as? NessieAppDelegate else { return }
    delegate.core.receiveURL(url)
  }

  public func sceneWillEnterForeground(_ scene: UIScene) {
    guard let delegate = UIApplication.shared.delegate as? NessieAppDelegate else { return }
    delegate.core.setForeground(true)
    rootController?.refreshAfterForeground()
  }

  public func sceneDidBecomeActive(_ scene: UIScene) {
    guard let delegate = UIApplication.shared.delegate as? NessieAppDelegate else { return }
    delegate.core.setForeground(true)
    rootController?.refreshAfterForeground()
  }

  public func sceneDidEnterBackground(_ scene: UIScene) {
    guard let delegate = UIApplication.shared.delegate as? NessieAppDelegate else { return }
    delegate.core.setForeground(false)
  }

  @available(iOS 27.1, *)
  private func observeHinge(in window: UIWindow) {
    let interaction = UIHingeInteraction { [weak self, weak window] _, update in
      guard let self, let window else { return }
      NessieDuoDisplay.setDuoWindow(update.hinge == nil ? nil : window)
      let open = update.hinge?.status == .partiallyOpen || update.hinge?.status == .fullyOpen
      if self.isInnerDisplay != open {
        self.isInnerDisplay = open
        window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
      }
      self.rootController?.refreshLayout()
    }
    hingeInteraction = interaction
    window.addInteraction(interaction)
  }
}
