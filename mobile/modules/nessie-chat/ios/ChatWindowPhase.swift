import SwiftUI
import UIKit

/// UIKit hosts chat inside the React Native window. Publish that window's own scene lifecycle
/// to the embedded SwiftUI tree, including when a conversation is pushed after activation.
struct ChatWindowPhase: UIViewRepresentable {
  @Binding var phase: ScenePhase

  func makeUIView(context: Context) -> Observer {
    let view = Observer()
    view.isUserInteractionEnabled = false
    view.report = { if phase != $0 { phase = $0 } }
    return view
  }

  func updateUIView(_ view: Observer, context: Context) {}

  final class Observer: UIView {
    var report: ((ScenePhase) -> Void)?

    override func didMoveToWindow() {
      super.didMoveToWindow()
      let center = NotificationCenter.default
      center.removeObserver(self)
      guard let scene = window?.windowScene else { return }
      for name in [UIScene.didActivateNotification, UIScene.willDeactivateNotification,
                   UIScene.willEnterForegroundNotification, UIScene.didEnterBackgroundNotification] {
        center.addObserver(self, selector: #selector(changed), name: name, object: scene)
      }
      // The window can attach during a SwiftUI update. Read its latest state on the next turn.
      DispatchQueue.main.async { [weak self, weak scene] in
        guard let self, let scene, self.window?.windowScene === scene else { return }
        switch scene.activationState {
        case .foregroundActive: self.report?(.active)
        case .background: self.report?(.background)
        default: self.report?(.inactive)
        }
      }
    }

    @objc private func changed(_ event: Notification) {
      switch event.name {
      case UIScene.didActivateNotification: report?(.active)
      case UIScene.didEnterBackgroundNotification: report?(.background)
      default: report?(.inactive)
      }
    }
  }
}
