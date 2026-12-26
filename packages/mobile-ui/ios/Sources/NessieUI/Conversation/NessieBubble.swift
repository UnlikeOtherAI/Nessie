import SwiftUI

/// Which side of a conversation a message stands on.
public enum NessieMessageSide: Equatable, Sendable {
  /// A row across the page under the author's name, as in a team's channel.
  case row
  /// The reader's own, on the right, without their name and picture.
  case mine
  /// Somebody else's, on the left. `named` shows who, where more than two talk.
  case theirs(named: Bool)

  var isMine: Bool { self == .mine }
  var isNamed: Bool { self == .row || self == .theirs(named: true) }
}

/// The words of a message in a bubble as wide as they are, up to most of the column: the reader's own
/// on the accent, anybody else's on the raised surface. Cards and files stand outside it.
public struct NessieBubble<Content: View>: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieLook) private var look
  private let isMine: Bool
  private let content: Content

  public init(isMine: Bool, @ViewBuilder content: () -> Content) {
    self.isMine = isMine
    self.content = content()
  }

  public var body: some View {
    NessieHugLayout(share: 0.84, most: NessieSize.readableWidth) {
      content
        .foregroundStyle(isMine ? palette.onAccent : palette.ink)
        .padding(.horizontal, NessieSpace.s16)
        .padding(.vertical, NessieSpace.s8)
        .background(isMine ? palette.accent : palette.surfaceRaised, in: RoundedRectangle.nessie(look.bubbleRadius))
    }
  }
}

/// As wide as its one view wants to be, and never more than a share of the room.
private struct NessieHugLayout: Layout {
  let share: CGFloat
  let most: CGFloat

  private func size(_ proposal: ProposedViewSize, _ subviews: Subviews) -> CGSize {
    guard let view = subviews.first else { return .zero }
    let room = proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? most
    let width = min(view.sizeThatFits(.unspecified).width.rounded(.up), room * share, most)
    return CGSize(width: width, height: view.sizeThatFits(ProposedViewSize(width: width, height: nil)).height)
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    size(proposal, subviews)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews.first?.place(at: bounds.origin, anchor: .topLeading, proposal: ProposedViewSize(bounds.size))
  }
}
