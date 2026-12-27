import NessieUI
import SwiftUI

/// A system list in the person's theme: the page takes the recessed colour and its rows the surface, where
/// a bare `List` keeps iOS's own white, grey and black. A row that sets its own background keeps it.
struct ThemedList<Content: View>: View {
  private let content: Content

  init(@ViewBuilder content: () -> Content) { self.content = content() }

  var body: some View {
    List { ThemedRows { content } }.modifier(ThemedPage())
  }
}

/// `ThemedList` for a form, whose fields, pickers and buttons take the form's shape.
struct ThemedForm<Content: View>: View {
  private let content: Content

  init(@ViewBuilder content: () -> Content) { self.content = content() }

  var body: some View {
    Form { ThemedRows { content } }.modifier(ThemedPage())
  }
}

private struct ThemedRows<Content: View>: View {
  @Environment(\.nessiePalette) private var palette
  @ViewBuilder let content: Content

  var body: some View {
    Group { content }.listRowBackground(palette.surface).listRowSeparatorTint(palette.divider)
  }
}

private struct ThemedPage: ViewModifier {
  @Environment(\.nessiePalette) private var palette

  func body(content: Content) -> some View {
    content.scrollContentBackground(.hidden).background(palette.surfaceSunken)
  }
}
