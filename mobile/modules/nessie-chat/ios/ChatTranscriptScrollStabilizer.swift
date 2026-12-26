import SwiftUI
import UIKit

/// Whether the end of a conversation is on screen. It is asked when something happens and nothing is drawn
/// from it: as state, each change drew the lazy rows again, which could move the end in and out for ever.
final class ChatTranscriptEnd {
  var isShown = true
}

/// Keeps the enclosing `UIScrollView` anchored and laid out across sheet presentations and
/// keyboard frame transitions so `LazyVStack` neither jumps past the end nor renders blank.
struct ChatTranscriptScrollStabilizer: UIViewRepresentable {
  let isSheetPresented: Bool
  let end: ChatTranscriptEnd
  let itemCount: Int

  func makeCoordinator() -> Coordinator {
    Coordinator()
  }

  func makeUIView(context: Context) -> ProbeView {
    let view = ProbeView()
    view.backgroundColor = .clear
    view.isUserInteractionEnabled = false
    view.coordinator = context.coordinator
    return view
  }

  func updateUIView(_ uiView: ProbeView, context: Context) {
    uiView.coordinator = context.coordinator
    context.coordinator.update(
      probe: uiView,
      isSheetPresented: isSheetPresented,
      end: end,
      itemCount: itemCount
    )
  }

  final class ProbeView: UIView {
    weak var coordinator: Coordinator?

    override func didMoveToWindow() {
      super.didMoveToWindow()
      coordinator?.attachIfNeeded(from: self)
    }
  }

  final class Coordinator: NSObject {
    private struct SheetScrollSnapshot {
      let wasAtEnd: Bool
      let offsetY: CGFloat
    }

    private weak var scrollView: UIScrollView?
    private var sizeObserver: NSKeyValueObservation?
    private var boundsObserver: NSKeyValueObservation?
    private var keyboardObservers: [NSObjectProtocol] = []
    private var wasSheetPresented = false
    private var snapshot: SheetScrollSnapshot?
    private var dismissedAt: Date?
    private var end = ChatTranscriptEnd()
    private var lastItemCount = 0
    private var isAdjusting = false

    deinit {
      sizeObserver?.invalidate()
      boundsObserver?.invalidate()
      let center = NotificationCenter.default
      for token in keyboardObservers { center.removeObserver(token) }
    }

    func update(probe: UIView, isSheetPresented: Bool, end: ChatTranscriptEnd, itemCount: Int) {
      attachIfNeeded(from: probe)
      let itemsChanged = itemCount != lastItemCount
      lastItemCount = itemCount
      self.end = end
      if isSheetPresented && !wasSheetPresented {
        if let scrollView {
          let insets = scrollView.adjustedContentInset
          let nearEnd = ChatTranscriptScrollMath.isNearBottom(
            offsetY: scrollView.contentOffset.y,
            contentHeight: scrollView.contentSize.height,
            viewportHeight: scrollView.bounds.height,
            topInset: insets.top,
            bottomInset: insets.bottom
          )
          snapshot = SheetScrollSnapshot(
            wasAtEnd: end.isShown || nearEnd,
            offsetY: scrollView.contentOffset.y
          )
        }
        dismissedAt = nil
      } else if !isSheetPresented && wasSheetPresented {
        dismissedAt = Date()
        scheduleRestorePasses()
      } else if isSheetPresented {
        restoreIfNeeded()
      } else if itemsChanged, end.isShown, let scrollView {
        forceVisibleLayout(on: scrollView)
      }
      wasSheetPresented = isSheetPresented
    }

    func attachIfNeeded(from probe: UIView) {
      var candidate: UIView? = probe.superview
      while let view = candidate, !(view is UIScrollView) {
        candidate = view.superview
      }
      guard let found = candidate as? UIScrollView, found !== scrollView else { return }
      tearDownObservers()
      scrollView = found
      sizeObserver = found.observe(\.contentSize, options: [.new]) { [weak self] _, _ in
        DispatchQueue.main.async { self?.handleGeometryChange() }
      }
      boundsObserver = found.observe(\.bounds, options: [.new]) { [weak self] _, _ in
        DispatchQueue.main.async { self?.handleGeometryChange() }
      }
      let center = NotificationCenter.default
      keyboardObservers = [
        center.addObserver(
          forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main
        ) { [weak self] _ in
          self?.handleKeyboardTransition()
        },
        center.addObserver(
          forName: UIResponder.keyboardDidHideNotification, object: nil, queue: .main
        ) { [weak self] _ in
          self?.handleKeyboardTransition()
        },
      ]
    }

    private func tearDownObservers() {
      sizeObserver?.invalidate()
      sizeObserver = nil
      boundsObserver?.invalidate()
      boundsObserver = nil
      let center = NotificationCenter.default
      for token in keyboardObservers { center.removeObserver(token) }
      keyboardObservers.removeAll()
    }

    private func handleKeyboardTransition() {
      if wasSheetPresented {
        restoreIfNeeded()
      } else if let dismissedAt, Date().timeIntervalSince(dismissedAt) < 0.45 {
        restoreIfNeeded()
        scheduleRestorePasses()
      } else if end.isShown, let scrollView, !scrollView.isDragging, !scrollView.isTracking {
        forceVisibleLayout(on: scrollView)
      }
    }

    private func handleGeometryChange() {
      guard let scrollView, !isAdjusting else { return }
      if wasSheetPresented {
        restoreIfNeeded()
        return
      }
      if let dismissedAt, Date().timeIntervalSince(dismissedAt) < 0.45 {
        restoreIfNeeded()
        return
      }
      guard !scrollView.isDragging, !scrollView.isTracking, !scrollView.isDecelerating else { return }
      let insets = scrollView.adjustedContentInset
      let clampedY = ChatTranscriptScrollMath.clampedOffsetY(
        offsetY: scrollView.contentOffset.y,
        contentHeight: scrollView.contentSize.height,
        viewportHeight: scrollView.bounds.height,
        topInset: insets.top,
        bottomInset: insets.bottom
      )
      if abs(scrollView.contentOffset.y - clampedY) > 0.5 {
        applyOffsetY(clampedY, on: scrollView)
      }
    }

    private func scheduleRestorePasses() {
      restoreIfNeeded()
      DispatchQueue.main.async { [weak self] in
        self?.restoreIfNeeded()
        DispatchQueue.main.async { [weak self] in
          self?.restoreIfNeeded()
        }
      }
    }

    private func restoreIfNeeded() {
      guard let scrollView, let snapshot, !isAdjusting else { return }
      guard !scrollView.isDragging, !scrollView.isTracking else { return }
      let insets = scrollView.adjustedContentInset
      let targetY = ChatTranscriptScrollMath.restoredOffsetY(
        wasPinnedToBottom: snapshot.wasAtEnd,
        savedOffsetY: snapshot.offsetY,
        contentHeight: scrollView.contentSize.height,
        viewportHeight: scrollView.bounds.height,
        topInset: insets.top,
        bottomInset: insets.bottom
      )
      if abs(scrollView.contentOffset.y - targetY) > 0.5 {
        applyOffsetY(targetY, on: scrollView)
      } else {
        forceVisibleLayout(on: scrollView)
      }
      if !wasSheetPresented, let dismissedAt, Date().timeIntervalSince(dismissedAt) >= 0.45 {
        self.snapshot = nil
        self.dismissedAt = nil
      }
    }

    private func applyOffsetY(_ y: CGFloat, on scrollView: UIScrollView) {
      isAdjusting = true
      defer { isAdjusting = false }
      scrollView.setContentOffset(CGPoint(x: scrollView.contentOffset.x, y: y), animated: false)
      forceVisibleLayout(on: scrollView)
    }

    private func forceVisibleLayout(on scrollView: UIScrollView) {
      scrollView.setNeedsLayout()
      scrollView.layoutIfNeeded()
      for child in scrollView.subviews {
        child.setNeedsLayout()
        child.layoutIfNeeded()
      }
    }
  }
}
