import SwiftUI

/// Draws nothing, and is there. SwiftUI starts no `.task` on a `Group` without content, so a part of a page that
/// loads what it shows keeps this in place until it has something. `scripts/lint-swift-loaders.mjs` asks for it.
struct LoadStandIn: View {
  var body: some View {
    Color.clear.frame(height: 0)
      .listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Color.clear)
      .accessibilityHidden(true)
  }
}
