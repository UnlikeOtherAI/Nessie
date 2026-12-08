import SwiftUI
import UIKit

struct ChannelsToolbarTeamButton: View {
  let name: String
  let photo: String
  let maximumWidth: CGFloat
  let open: () -> Void

  var body: some View {
    ChannelsTeamLabel(name: name, photo: photo)
      .frame(minWidth: 44, maxWidth: maximumWidth, minHeight: 44, maxHeight: 44, alignment: .leading)
      .fixedSize()
      .accessibilityHidden(true)
      .overlay { TeamPickerHitTarget(name: name, open: open) }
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
