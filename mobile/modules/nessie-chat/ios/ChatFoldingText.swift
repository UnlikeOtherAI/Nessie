import NessieUI
import SwiftUI

private struct ChatTextHeight: PreferenceKey {
  static let defaultValue: CGFloat = 0
  static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

/// A long older message folds to a fixed height with "Show all", as on the web. A message drawn
/// whole, the newest, stays whole while it is on screen even once somebody writes after it.
struct ChatFoldingText<Content: View>: View {
  /// An older message, not the conversation's newest.
  let older: Bool
  @ViewBuilder let content: () -> Content

  @State private var height: CGFloat = 0
  @State private var expanded = false
  @State private var shownWhole = false

  /// Only text clearly taller than the folded height is worth folding.
  private var foldable: Bool { older && !shownWhole && height > 400 }
  private var collapsed: Bool { foldable && !expanded }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      content()
        .fixedSize(horizontal: false, vertical: true)
        .background(GeometryReader { proxy in
          Color.clear.preference(key: ChatTextHeight.self, value: proxy.size.height)
        })
        .frame(height: collapsed ? 240 : nil, alignment: .top)
        .clipped()
        .contentShape(Rectangle())
        .mask(LinearGradient(
          stops: [.init(color: .black, location: 0.55), .init(color: collapsed ? .clear : .black, location: 1)],
          startPoint: .top, endPoint: .bottom))
      if foldable {
        NessieLink(L(expanded ? "Show less" : "Show all")) { expanded.toggle() }
      }
    }
    .onPreferenceChange(ChatTextHeight.self) { height = $0 }
    .onAppear { if !older { shownWhole = true } }
  }
}
