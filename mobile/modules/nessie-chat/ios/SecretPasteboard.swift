import UIKit

/// Every copy of a secret: it stays on this device and iOS takes it away when its time runs out.
/// `SecretClipboard.kt` does the same on Android.
enum SecretPasteboard {
  /// For a value a person carries to another app at their own pace, such as a webhook's address.
  static let carry: TimeInterval = 1_800

  static func copy(_ value: String, for seconds: TimeInterval = carry) {
    UIPasteboard.general.setItems([["public.utf8-plain-text": value]], options: [
      .localOnly: true, .expirationDate: Date().addingTimeInterval(seconds)
    ])
  }
}
