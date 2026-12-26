import SwiftUI
import UIKit

/// Lightweight placeholder kept in `UINavigationController` for buried back-stack entries whose
/// SwiftUI view graph and `ChatAPI` session were evicted to save memory. Rehydrates seamlessly
/// when popped back into the active window.
@MainActor
final class DeferredStackScreenController: UIViewController {
  let key: String
  let address: String
  private let palette: ChatPalette

  init(key: String, address: String, title: String?, palette: ChatPalette) {
    self.key = key
    self.address = address
    self.palette = palette
    super.init(nibName: nil, bundle: nil)
    navigationItem.backButtonDisplayMode = .minimal
    if let title, !title.isEmpty { navigationItem.title = title }
  }

  @MainActor required dynamic init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(palette.surface)
  }

  func updateSurface(_ color: UIColor) {
    viewIfLoaded?.backgroundColor = color
  }
}
