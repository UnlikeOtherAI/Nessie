import SwiftUI
import UIKit

struct ChannelsToolbarTeamButton: View {
  let name: String
  let photo: String
  let maximumWidth: CGFloat
  let open: () -> Void

  var body: some View {
    TeamButtonLayout(maximumWidth: maximumWidth) {
      ChannelsTeamLabel(name: name, photo: photo)
    }
      .accessibilityHidden(true)
      .overlay { TeamPickerHitTarget(name: name, open: open) }
  }
}

/// Size a short name to its content and let ViewThatFits abbreviate a long one within the bar.
private struct TeamButtonLayout: Layout {
  let maximumWidth: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let ideal = subviews.first?.sizeThatFits(.unspecified).width ?? 44
    return CGSize(width: max(44, min(ideal, maximumWidth, proposal.width ?? maximumWidth)), height: 44)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews.first?.place(at: CGPoint(x: bounds.minX, y: bounds.midY), anchor: .leading,
                          proposal: ProposedViewSize(bounds.size))
  }
}

/// The label sets the toolbar item's size. UIKit receives touches anywhere inside it.
private struct TeamPickerHitTarget: UIViewRepresentable {
  let name: String
  let open: () -> Void

  func makeUIView(context: Context) -> UIButton {
    let button = UIButton(type: .custom)
    button.accessibilityIdentifier = "nessie.channels.team"
    return button
  }

  func updateUIView(_ button: UIButton, context: Context) {
    button.addAction(UIAction(identifier: UIAction.Identifier("open-team-picker")) { _ in open() },
                     for: .primaryActionTriggered)
    button.accessibilityLabel = L("Switch team")
    button.accessibilityValue = name
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: UIButton, context: Context) -> CGSize? {
    proposal.replacingUnspecifiedDimensions(by: CGSize(width: 44, height: 44))
  }
}
