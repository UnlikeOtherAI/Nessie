import NessieUI
import SwiftUI

/// A text field in the theme's colours. The system's own bordered field is black or white whatever the theme is.
struct ThemedFieldStyle: TextFieldStyle {
  @EnvironmentObject private var palette: ChatPalette

  // swiftlint:disable:next identifier_name
  func _body(configuration: TextField<Self._Label>) -> some View {
    configuration.padding(.horizontal, NessieSpace.s8).padding(.vertical, 7)
      .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: NessieRadius.md))
      .overlay { RoundedRectangle(cornerRadius: NessieRadius.md).strokeBorder(palette.divider) }
  }
}

extension TextFieldStyle where Self == ThemedFieldStyle {
  static var themed: ThemedFieldStyle { ThemedFieldStyle() }
}

private struct PageFooter: ViewModifier {
  @EnvironmentObject private var palette: ChatPalette

  func body(content: Content) -> some View {
    content.background {
      palette.surface.overlay(alignment: .top) { palette.divider.frame(height: 1) }
        .ignoresSafeArea(edges: .bottom)
    }
  }
}

extension View {
  /// What stays under a page while it scrolls, on the page's own colour.
  func pageFooter() -> some View { modifier(PageFooter()) }
}
