import SwiftUI

/// The room a control asks for when it stands on its own in a section, among rows that have theirs.
private struct NessieSectionInsetKey: _ViewTraitKey {
  static let defaultValue: CGFloat? = nil
}

extension View {
  /// Lets a section give this control the margins of a row. Anywhere else it changes nothing.
  /// Nil takes that back, for a control that is given its margins where it is used.
  func nessieSectionInset(vertical: CGFloat? = NessieSpace.s8) -> some View {
    _trait(NessieSectionInsetKey.self, vertical)
  }
}
