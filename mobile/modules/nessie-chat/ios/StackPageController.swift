import SwiftUI
import UIKit

/// A screen of the stack that draws a SwiftUI page. What the page presents (a sheet, a menu, a question) belongs to
/// it: UIKit would leave it standing over the next screen, where it speaks for a page whose session has ended.
class StackPageController: UIHostingController<AnyView> {
  private weak var presentedByPage: UIViewController?

  override func present(_ next: UIViewController, animated: Bool, completion: (() -> Void)? = nil) {
    presentedByPage = next
    super.present(next, animated: animated, completion: completion)
  }

  /// Another screen takes this one's place, as a link or a notification asks for it.
  func closePresented() {
    guard let sheet = presentedByPage, !sheet.isBeingDismissed, sheet.presentingViewController != nil else { return }
    // UIKit ignores a close while the sheet is still on its way up.
    if sheet.isBeingPresented, let opening = sheet.transitionCoordinator,
      opening.animate(alongsideTransition: nil, completion: { [weak self] _ in self?.closePresented() }) {
      return
    }
    presentedByPage = nil
    sheet.presentingViewController?.dismiss(animated: true)
  }
}
