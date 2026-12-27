#if canImport(FirebaseCore)
import FirebaseCore
#endif
import Foundation
import NessieChat
import UIKit
import UserNotifications

@main
@MainActor
public final class NessieAppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
  public var window: UIWindow?
  public private(set) lazy var core: AppCore = {
    let layout = CoreLayout(besideList: !AppConfig.current.isFamily && UIDevice.current.userInterfaceIdiom == .pad)
    return AppCore(config: .current, initialLayout: layout)
  }()

  public var pendingURLs: [URL] = []

  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    configureFirebaseIfReal()
    UNUserNotificationCenter.current().delegate = self
    core.start()
    if let url = launchOptions?[.url] as? URL {
      core.receiveURL(url)
    }
    if let remote = launchOptions?[.remoteNotification] as? [AnyHashable: Any] {
      core.receivePush(userInfo: remote)
    }
    return true
  }

  public func application(
    _ application: UIApplication,
    configurationForConnecting connectingSceneSession: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    if connectingSceneSession.role == .windowExternalDisplayNonInteractive {
      let ext = UISceneConfiguration(name: "External Display", sessionRole: connectingSceneSession.role)
      ext.delegateClass = NSClassFromString("NessieKelpieExternalSceneDelegate") as? UIResponder.Type
      return ext
    }
    let config = UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
    config.delegateClass = NessieSceneDelegate.self
    return config
  }

  public func application(
    _ application: UIApplication,
    supportedInterfaceOrientationsFor window: UIWindow?
  ) -> UIInterfaceOrientationMask {
    if UIDevice.current.userInterfaceIdiom == .pad { return .all }
    if let scene = window?.windowScene?.delegate as? NessieSceneDelegate, scene.isInnerDisplay {
      return .allButUpsideDown
    }
    return .portrait
  }

  public func application(
    _ application: UIApplication,
    didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
  ) {
    core.push.didRegisterDeviceToken(deviceToken)
  }

  public func application(
    _ application: UIApplication,
    didFailToRegisterForRemoteNotificationsWithError error: Error
  ) {
    // Simulator or restricted profiles do not grant APNs tokens.
  }

  public func applicationDidReceiveMemoryWarning(_ application: UIApplication) {
    core.trimMemory(background: false)
  }

  // MARK: - UNUserNotificationCenterDelegate

  nonisolated public func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification
  ) async -> UNNotificationPresentationOptions {
    [.banner, .list, .sound, .badge]
  }

  nonisolated public func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse
  ) async {
    let info = response.notification.request.content.userInfo
    let callID = info["callId"] as? String
    let channelID = info["channelId"] as? String
    let address = (info["url"] as? String) ?? (info["path"] as? String)
    await MainActor.run {
      self.core.receivePush(callID: callID, channelID: channelID, address: address)
    }
  }

  // MARK: - Conditional Firebase

  private func configureFirebaseIfReal() {
    #if canImport(FirebaseCore)
    guard FirebaseApp.app() == nil,
          let plistURL = Bundle.main.url(forResource: "GoogleService-Info", withExtension: "plist"),
          let dict = NSDictionary(contentsOf: plistURL),
          let projectID = dict["PROJECT_ID"] as? String,
          !projectID.isEmpty,
          projectID != "local-simulator" else { return }
    FirebaseApp.configure()
    #endif
  }
}
