import NessieUI
import SwiftUI

/// One Home card: a heading with what it opens, and rows.
struct FamilyHomeCard<Trailing: View, Content: View>: View {
  let title: String
  @ViewBuilder let trailing: () -> Trailing
  @ViewBuilder let content: () -> Content

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      NessieSectionHeader(title) { trailing() }
      NessieSection { content() }
    }
    // A group with a name: without `contain`, the name would replace every row's own.
    .accessibilityElement(children: .contain)
    .accessibilityLabel(title)
  }
}

extension FamilyHomeCard where Trailing == EmptyView {
  init(title: String, @ViewBuilder content: @escaping () -> Content) {
    self.init(title: title, trailing: { EmptyView() }, content: content)
  }
}

/// A card that loads and fails by itself, so one refused read never blanks Home.
struct FamilyHomeLoading<Value, Content: View>: View {
  let title: String
  let phase: NessieLoadPhase<Value>
  let retry: () -> Void
  @ViewBuilder let content: (Value) -> Content

  var body: some View {
    switch phase {
    case .loading:
      FamilyHomeCard(title: title) { NessieSpinner(familyHomeText("home.card.loading")) }
    case .failed:
      FamilyHomeCard(title: title) {
        NessieErrorState(familyHomeText("home.card.failed"), layout: .inline, retry: retry)
      }
    case .loaded(let value):
      content(value)
    }
  }
}
