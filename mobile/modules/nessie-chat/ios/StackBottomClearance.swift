import SwiftUI
import UIKit

/// The room every native screen leaves for the tab bar that floats over the stack.
struct StackBottomClearance: View {
  @EnvironmentObject private var palette: ChatPalette
  @State private var keyboardVisible = false
  private static var window: UIWindow? {
    UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows).first(where: \.isKeyWindow)
  }
  private var clearance: CGFloat {
    guard !keyboardVisible, palette.clearance > 0 else { return 0 }
    return max(0, palette.clearance - (Self.window?.safeAreaInsets.bottom ?? 0))
  }
  var body: some View {
    Color.clear.frame(height: clearance)
      .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)) {
        keyboardVisible = coversTabBar($0)
      }
      .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
        keyboardVisible = false
      }
  }

  /// A hardware or floating keyboard is announced too, and leaves the tab bar where it is.
  private func coversTabBar(_ note: Notification) -> Bool {
    guard let window = Self.window,
      let frame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect, !frame.isEmpty else { return false }
    return window.bounds.maxY - window.convert(frame, from: window.screen.coordinateSpace).minY >= palette.clearance
  }
}
