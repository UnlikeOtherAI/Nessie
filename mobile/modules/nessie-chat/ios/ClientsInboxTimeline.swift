import SwiftUI

/// A conversation's list. It opens at its newest message and follows the next while the person is still there;
/// somebody reading further up is left where they are, as on the web. A `List` ignores `scrollPosition(id:)`,
/// so a row after the messages is scrolled to.
struct ClientsInboxTimeline<Rows: View>: View {
  /// The newest message, or nil while nothing is to be followed.
  let newest: String?
  @ViewBuilder let rows: Rows
  @State private var atEnd = true
  private let end = "clients-inbox-end"

  var body: some View {
    ScrollViewReader { scroll in
      ThemedList {
        rows
        Color.clear.frame(height: 1).id(end)
          .listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Color.clear)
          .accessibilityHidden(true)
          .onAppear { atEnd = true }
          .onDisappear { atEnd = false }
      }
      .keepsMediaPlaying()
      .onChange(of: newest, initial: true) { earlier, next in
        // Asked before the new message is laid out, which moves the end off the screen.
        guard next != nil, atEnd || earlier == nil else { return }
        Task { @MainActor in
          await Task.yield()
          scroll.scrollTo(end, anchor: .bottom)
          // Rows below the first screen have only estimated heights until they are drawn.
          try? await Task.sleep(for: .milliseconds(150))
          scroll.scrollTo(end, anchor: .bottom)
        }
      }
    }
  }
}
