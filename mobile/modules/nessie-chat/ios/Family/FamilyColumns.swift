import NessieUI
import SwiftUI

/// The two columns of a wide screen; on a phone they stack, the left one first.
struct FamilyColumns<Left: View, Right: View>: View {
  @Environment(\.horizontalSizeClass) private var sizeClass
  @ViewBuilder let left: () -> Left
  @ViewBuilder let right: () -> Right

  var body: some View {
    if sizeClass == .regular {
      HStack(alignment: .top, spacing: NessieSpace.s0) {
        VStack(spacing: NessieSpace.s16) { left() }.frame(maxWidth: .infinity, alignment: .top)
        VStack(spacing: NessieSpace.s16) { right() }.frame(maxWidth: .infinity, alignment: .top)
      }
    } else {
      left()
      right()
    }
  }
}

/// Cards of one kind: side by side on a wide screen, one under the other on a phone.
struct FamilyCardGrid<Content: View>: View {
  @Environment(\.horizontalSizeClass) private var sizeClass
  @ViewBuilder let content: () -> Content

  var body: some View {
    if sizeClass == .regular {
      LazyVGrid(
        columns: [GridItem(.adaptive(minimum: 300), spacing: NessieSpace.s0, alignment: .top)],
        spacing: NessieSpace.s16, content: content)
    } else {
      content()
    }
  }
}
