import os
import SwiftUI
import UIKit

/// Light or dark as the device has it, and as the app's theme has it. The two differ when a person chose a dark
/// theme on a light device. What the system draws over the app (alerts, menus, keyboards) follows the window, so
/// the window takes the theme's.
@MainActor enum SystemAppearance {
  /// Hears that the device itself went light or dark.
  static var changed: (() -> Void)?
  private static weak var watched: UIWindowScene?
  private nonisolated static let device = OSAllocatedUnfairLock<Bool?>(initialState: nil)

  /// Whether the device is dark. Nil until a window takes the theme's side; until then the window has the device's.
  nonisolated static var isDark: Bool? { device.withLock { $0 } }

  static func dress(_ window: UIWindow?, as scheme: ColorScheme) {
    guard let window, let scene = window.windowScene else { return }
    watch(scene)
    let style: UIUserInterfaceStyle = scheme == .dark ? .dark : .light
    if window.overrideUserInterfaceStyle != style { window.overrideUserInterfaceStyle = style }
  }

  private static func watch(_ scene: UIWindowScene) {
    guard watched !== scene else { return }
    watched = scene
    read(scene)
    // The scene keeps the device's own appearance, whatever its windows were given.
    scene.registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (scene: UIWindowScene, _) in
      read(scene)
      changed?()
    }
  }

  private static func read(_ scene: UIWindowScene) {
    let dark = scene.traitCollection.userInterfaceStyle == .dark
    device.withLock { $0 = dark }
  }
}
