import SwiftUI
import UIKit

/// The navigation bar hosts the SwiftUI label, but UIKit owns the whole button's touch rectangle.
struct ChannelsToolbarTeamButton: UIViewRepresentable {
  let name: String
  let photo: String
  let width: CGFloat
  let palette: ChatPalette
  let open: () -> Void

  func makeUIView(context: Context) -> UIButton {
    let button = UIButton(type: .custom)
    button.accessibilityIdentifier = "nessie.channels.team"
    return button
  }

  func updateUIView(_ button: UIButton, context: Context) {
    let label = UIHostingConfiguration {
      ChannelsTeamLabel(name: name, photo: photo)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .environmentObject(palette)
        .environment(\.colorScheme, palette.contentScheme)
    }
    .margins(.all, 0)
    if let hosted = button.subviews.first(where: { $0 is UIContentView }) as? (UIView & UIContentView) {
      hosted.configuration = label
    } else {
      let content = label.makeContentView()
      content.isUserInteractionEnabled = false
      content.accessibilityElementsHidden = true
      content.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      content.frame = button.bounds
      button.addSubview(content)
    }
    button.addAction(UIAction(identifier: UIAction.Identifier("open-team-picker")) { _ in open() },
      for: .primaryActionTriggered)
    button.accessibilityLabel = L("Switch team")
    button.accessibilityValue = name
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: UIButton, context: Context) -> CGSize? {
    CGSize(width: width, height: 44)
  }
}
