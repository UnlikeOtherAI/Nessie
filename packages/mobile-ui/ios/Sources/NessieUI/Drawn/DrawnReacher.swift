import SwiftUI
import UIKit

/// Stands at a place of a drawn page and brings it to the top of whatever scrolls around it. The page is drawn in
/// strips that exist only near the screen, so SwiftUI's own reader has nothing to scroll to.
struct DrawnReacher: UIViewRepresentable {
  let reach: NessieDrawnReach

  final class Coordinator { var done: NessieDrawnReach? }

  func makeCoordinator() -> Coordinator { Coordinator() }

  func makeUIView(context: Context) -> UIView { UIView() }

  func updateUIView(_ view: UIView, context: Context) {
    guard context.coordinator.done != reach else { return }
    context.coordinator.done = reach
    // The view has its place only after this update.
    DispatchQueue.main.async { [weak view] in
      guard let view, let scroll = Self.scroll(around: view) else { return }
      let place = view.convert(CGPoint.zero, to: scroll).y
      scroll.setContentOffset(
        CGPoint(x: scroll.contentOffset.x, y: Self.offset(for: place, in: scroll)),
        animated: !UIAccessibility.isReduceMotionEnabled)
    }
  }

  private static func scroll(around view: UIView) -> UIScrollView? {
    var next = view.superview
    while let found = next {
      if let scroll = found as? UIScrollView { return scroll }
      next = found.superview
    }
    return nil
  }

  private static func offset(for place: CGFloat, in scroll: UIScrollView) -> CGFloat {
    let edges = scroll.adjustedContentInset
    let last = max(-edges.top, scroll.contentSize.height - scroll.bounds.height + edges.bottom)
    return min(last, max(-edges.top, place - edges.top))
  }
}
