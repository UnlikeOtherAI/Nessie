import SwiftUI
import UIKit

/// The text size a person chose for themselves everywhere, on top of the one this device is set to.
/// The web writes its body text at 14, 16 or 18 points: these steps are the nearest ones to that.
struct ChosenTextSize: ViewModifier {
  @Environment(\.dynamicTypeSize) private var device
  let choice: String?

  func body(content: Content) -> some View {
    content.environment(\.dynamicTypeSize, Self.size(choice, on: device))
  }

  static func size(_ choice: String?, on device: DynamicTypeSize) -> DynamicTypeSize {
    let sizes = DynamicTypeSize.allCases
    let steps = choice == "small" ? -2 : choice == "large" ? 1 : 0
    guard let index = sizes.firstIndex(of: device) else { return device }
    return sizes[min(max(index + steps, 0), sizes.count - 1)]
  }
}

extension DynamicTypeSize {
  /// For a font that UIKit makes, which knows only the size of the device.
  var traits: UITraitCollection { UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(self)) }
}

extension UIView {
  /// SwiftUI keeps its text size to itself, so a view of UIKit inside it has to be told.
  func followTextSize(_ size: DynamicTypeSize) {
    let category = UIContentSizeCategory(size)
    if traitCollection.preferredContentSizeCategory != category {
      traitOverrides.preferredContentSizeCategory = category
    }
  }
}
