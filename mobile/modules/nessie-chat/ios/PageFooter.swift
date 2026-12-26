import SwiftUI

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
