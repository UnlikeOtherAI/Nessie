import SwiftUI
import UIKit

/// Placeholder shown on the iPad Channels detail floor before a conversation opens or when empty.
final class ChannelsEmptyFloorController: UIHostingController<AnyView> {
  private let palette: ChatPalette
  private let topBackdrop = StackTopBackdrop()

  init(palette: ChatPalette) {
    self.palette = palette
    super.init(rootView: AnyView(EmptyView()))
    navigationItem.backButtonDisplayMode = .minimal
    let view = ContentUnavailableView(L("Choose a conversation"), systemImage: "bubble.left.and.bubble.right")
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(palette.surface.ignoresSafeArea(edges: .bottom))
      .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
    rootView = AnyView(LocalizedChatRoot(palette: palette, content: view))
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) { fatalError("init(coder:) is not supported") }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(palette.surface)
    topBackdrop.attach(to: view, rail: UIColor(palette.rail))
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    topBackdrop.sendToBack(in: view)
  }

  func updateSurface(_ color: UIColor, rail: UIColor) {
    viewIfLoaded?.backgroundColor = color
    topBackdrop.update(rail)
  }
}
