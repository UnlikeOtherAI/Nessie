import SwiftUI
import UIKit

/// What stands on the screen that nobody may photograph: a shown password, a key, or one being typed.
@MainActor
enum SecretScreens {
  private static let marks = NSHashTable<UIView>.weakObjects()

  /// A screen beneath another has no window, so only what a person can reach counts.
  static var showing: Bool { marks.allObjects.contains { $0.window != nil } }

  fileprivate static func add(_ mark: UIView) { marks.add(mark) }
}

private struct SecretMark: UIViewRepresentable {
  func makeUIView(context: Context) -> UIView {
    let view = UIView()
    view.isUserInteractionEnabled = false
    SecretScreens.add(view)
    return view
  }

  func updateUIView(_ view: UIView, context: Context) {}
}

extension View {
  /// While this is on screen, shaking the device takes no picture (ShakeReport.swift). A field for a secret
  /// passes whether anything has been typed into it.
  func secretOnScreen(_ shown: Bool = true) -> some View {
    background { if shown { SecretMark().accessibilityHidden(true) } }
  }
}
