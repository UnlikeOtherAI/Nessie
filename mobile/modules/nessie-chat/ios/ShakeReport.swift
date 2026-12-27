import UIKit

/// Shaking the device opens Feedback with a picture of the screen. The app core says whether somebody is
/// signed in and Feedback is not open already (`mobile/src/core/navigation/shake-report.ts`); only then is the
/// picture taken. It stays in memory until Feedback takes it.
@MainActor
enum ShakeReport {
  /// Tells the core that the device was shaken.
  static var send: (() -> Void)?

  private struct Held {
    let generation: String
    let file: FeedbackFile
    let taken = Date()
  }

  /// Feedback opens at once. A picture it did not take by then is of no use to anybody.
  private static let patience: TimeInterval = 10
  private static weak var window: UIWindow?
  private static var held: Held?

  static func shaken(_ window: UIWindow) {
    guard ready(window) else { return }
    self.window = window
    send?()
  }

  /// False when nothing may be photographed now.
  static func photograph(for generation: String) -> Bool {
    guard let window, ready(window) else { return false }
    let format = UIGraphicsImageRendererFormat.preferred()
    format.scale = min(format.scale, 2)
    var drawn = false
    let data = UIGraphicsImageRenderer(bounds: window.bounds, format: format).pngData { _ in
      drawn = window.drawHierarchy(in: window.bounds, afterScreenUpdates: false)
    }
    guard drawn else { return false }
    let name = "feedback-\(Int(Date().timeIntervalSince1970 * 1_000)).png"
    held = Held(generation: generation, file: FeedbackFile(name: name, mime: "image/png", data: data))
    return true
  }

  /// The picture for the Feedback page of this session, once.
  static func take(for generation: String) -> FeedbackFile? {
    defer { Self.held = nil }
    guard let held = Self.held, held.generation == generation, Date().timeIntervalSince(held.taken) < patience
    else { return nil }
    return held.file
  }

  static func forget(_ generation: String) {
    if held?.generation == generation { held = nil }
  }

  static func clear() {
    held = nil
  }

  /// A sheet stands over every page, Feedback included, and may hold something unsaved. While a person types,
  /// shaking belongs to the system's Undo.
  private static func ready(_ window: UIWindow) -> Bool {
    guard let root = window.rootViewController, root.presentedViewController == nil,
      window.windowScene?.activationState == .foregroundActive, !SecretScreens.showing
    else { return false }
    return firstResponder(in: window)?.undoManager?.canUndo != true
  }

  private static func firstResponder(in view: UIView) -> UIView? {
    if view.isFirstResponder { return view }
    for child in view.subviews {
      if let found = firstResponder(in: child) { return found }
    }
    return nil
  }
}

extension UIWindow {
  /// UIKit offers a shake to the focused view and then to its window. A development build of React Native
  /// replaces this with its own menu.
  override open func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
    if motion == .motionShake { ShakeReport.shaken(self) }
    super.motionEnded(motion, with: event)
  }
}
