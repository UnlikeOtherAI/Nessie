import ExpoModulesCore
import UIKit

/// Starts watching before anything else of the app runs.
public final class LiveProgressAppDelegate: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    if #available(iOS 17.2, *) { LiveProgressCenter.shared.start() }
    return true
  }
}

/// What JavaScript needs of live progress: what to register this phone with, and to clear it on sign-out.
public final class NessieLiveProgressModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NessieLiveProgress")
    Events("onPhoneChange")

    OnCreate { [weak self] in
      Task { @MainActor in
        if #available(iOS 17.2, *) {
          LiveProgressCenter.shared.changed = { self?.sendEvent("onPhoneChange") }
        }
      }
    }

    Function("configure") { (apiOrigin: String) in
      Task { @MainActor in
        if #available(iOS 17.2, *) { LiveProgressCenter.shared.configure(apiOrigin: apiOrigin) }
      }
    }

    AsyncFunction("phone") { () -> [String: String]? in
      guard #available(iOS 17.2, *) else { return nil }
      return await MainActor.run { LiveProgressCenter.shared.startToken.map { ["startToken": $0] } }
    }

    AsyncFunction("clear") { () in
      if #available(iOS 17.2, *) { await LiveProgressCenter.shared.clear() }
    }
  }
}
