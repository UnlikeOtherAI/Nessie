import SwiftUI

/// The room a control asks for when it stands on its own in a section, among rows that have theirs.
struct NessieSectionInsetKey: _ViewTraitKey {
  static let defaultValue: CGFloat? = nil
}

/// Set by `nessiePageMargin`. SwiftUI keeps the value nearest the control, so a margin given where the control is
/// used cannot take back what the control asks for: it says so with a trait of its own.
struct NessieOwnMarginKey: _ViewTraitKey {
  static let defaultValue = false
}

extension View {
  /// Lets a section give this control the margins of a row. Anywhere else it changes nothing.
  func nessieSectionInset(vertical: CGFloat = NessieSpace.s8) -> some View {
    _trait(NessieSectionInsetKey.self, vertical)
  }
}
