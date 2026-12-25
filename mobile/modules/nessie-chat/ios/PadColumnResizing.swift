import UIKit

/// The width of the iPad's list column: the seam a person drags, its pill, and the width each section keeps.
extension PadColumns: UIGestureRecognizerDelegate {
  func applyColumnWidth(explicit: CGFloat?, persist: Bool) {
    let totalWidth = currentBounds.width
    guard totalWidth > 0 else { return }
    let allowed = PadColumnSizing.bounds(for: totalWidth)
    if split.minimumPrimaryColumnWidth != allowed.lowerBound {
      split.minimumPrimaryColumnWidth = allowed.lowerBound
    }
    if split.maximumPrimaryColumnWidth != allowed.upperBound {
      split.maximumPrimaryColumnWidth = allowed.upperBound
    }
    let targetWidth: CGFloat
    if let explicit {
      targetWidth = PadColumnSizing.clamp(explicit, totalWidth: totalWidth)
    } else if let session = resizeSession, session.matches(currentSection: activeSectionKey) {
      targetWidth = PadColumnSizing.clamp(activeWidth, totalWidth: totalWidth)
    } else {
      let key = PadColumnSizing.storageKey(section: activeSectionKey)
      let stored = UserDefaults.standard.object(forKey: key) as? Double
      targetWidth = PadColumnSizing.resolvedWidth(storedFraction: stored, totalWidth: totalWidth)
    }
    activeWidth = targetWidth
    if abs(split.preferredPrimaryColumnWidth - targetWidth) > 0.5 {
      split.preferredPrimaryColumnWidth = targetWidth
    }
    if persist {
      let fraction = PadColumnSizing.fraction(for: targetWidth, totalWidth: totalWidth)
      UserDefaults.standard.set(fraction, forKey: PadColumnSizing.storageKey(section: activeSectionKey))
    }
  }

  func isSplitterVisible(in surface: UIView) -> Bool {
    signedIn && wide && split.displayMode == .oneBesideSecondary && surface.bounds.width >= 700
  }

  func seamX(in surface: UIView) -> CGFloat {
    let rtl = split.view.effectiveUserInterfaceLayoutDirection == .rightToLeft
    let secondary: UIView = secondaryContainer.view
    let frame = secondary.isDescendant(of: surface) ? secondary.convert(secondary.bounds, to: surface) : .zero
    if frame.width > 0 {
      return rtl ? frame.maxX : frame.minX
    }
    let col = split.primaryColumnWidth > 0 ? split.primaryColumnWidth : activeWidth
    return rtl ? surface.bounds.width - col : col
  }

  func topY(in surface: UIView) -> CGFloat {
    detail.isNavigationBarHidden
      ? surface.safeAreaInsets.top
      : detail.navigationBar.convert(detail.navigationBar.bounds, to: surface).maxY
  }

  func canDetailInteractivePop() -> Bool {
    guard detail.viewControllers.count > 1, detail.transitionCoordinator == nil,
          let pop = detail.interactivePopGestureRecognizer, pop.isEnabled else {
      return false
    }
    return pop.delegate?.gestureRecognizerShouldBegin?(pop) ?? true
  }

  func cancelActiveResize() {
    guard resizeSession != nil || splitter.isActivelyResizing else { return }
    resizeSession = nil
    splitter.hideImmediately()
    if seamPan.state == .began || seamPan.state == .changed {
      seamPan.isEnabled = false
      seamPan.isEnabled = true
    }
  }

  @objc func handleSeamTap(_ gesture: UITapGestureRecognizer) {
    guard gesture.state == .ended else { return }
    splitter.revealAndScheduleHide()
  }

  @objc func handleSeamPan(_ gesture: UIPanGestureRecognizer) {
    switch gesture.state {
    case .began:
      resizeSession = PadColumnResizeSession(section: activeSectionKey, startWidth: activeWidth)
      splitter.beginResize()
    case .changed:
      guard let session = resizeSession, session.matches(currentSection: activeSectionKey) else {
        cancelActiveResize()
        return
      }
      let rawDx = gesture.translation(in: gesture.view).x
      let dx = split.view.effectiveUserInterfaceLayoutDirection == .rightToLeft ? -rawDx : rawDx
      UIView.performWithoutAnimation {
        applyColumnWidth(explicit: session.startWidth + dx, persist: false)
        split.view.setNeedsLayout()
        split.view.layoutIfNeeded()
      }
      onColumnResize?()
    case .ended, .cancelled, .failed:
      let session = resizeSession
      resizeSession = nil
      let endedNormally = gesture.state == .ended
      if let storageKey = session?.commitStorageKey(endedNormally: endedNormally, currentSection: activeSectionKey),
         currentBounds.width > 0 {
        let fraction = PadColumnSizing.fraction(for: activeWidth, totalWidth: currentBounds.width)
        UserDefaults.standard.set(fraction, forKey: storageKey)
        splitter.endResize(keepRevealedBriefly: true)
      } else {
        splitter.endResize(keepRevealedBriefly: false)
        UIView.performWithoutAnimation {
          applyColumnWidth(explicit: nil, persist: false)
          split.view.setNeedsLayout()
          split.view.layoutIfNeeded()
        }
        onColumnResize?()
      }
    default:
      break
    }
  }

  func layoutSplitter(in surface: UIView) {
    guard isSplitterVisible(in: surface) else {
      splitter.hideImmediately()
      splitter.isHidden = true
      return
    }
    let originY = topY(in: surface)
    let frame = CGRect(
      x: seamX(in: surface) - PadColumnSizing.hitHalfWidth,
      y: originY,
      width: PadColumnSizing.hitWidth,
      height: max(0, surface.bounds.height - originY)
    )
    if splitter.frame != frame { splitter.frame = frame }
    if splitter.isHidden { splitter.isHidden = false }
    splitter.updateAccessibility(width: activeWidth, totalWidth: surface.bounds.width)
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard let surface = gestureRecognizer.view, isSplitterVisible(in: surface) else { return false }
    let point = touch.location(in: surface)
    guard point.y >= topY(in: surface) else { return false }
    let onPill = splitter.isShown && (touch.view === splitter || touch.view?.isDescendant(of: splitter) == true)
    let dist = abs(point.x - seamX(in: surface))
    if gestureRecognizer === seamPan {
      guard onPill || dist <= PadColumnSizing.hitHalfWidth else { return false }
      panStartedOnPill = onPill
      panStartedInDetail = !onPill && (touch.view?.isDescendant(of: detail.view) == true)
      return true
    }
    if gestureRecognizer === seamTap {
      if onPill { return true }
      guard dist <= PadColumnSizing.tapHalfWidth else { return false }
      var node = touch.view
      while let current = node, current !== surface {
        if current is UIControl { return false }
        node = current.superview
      }
      return true
    }
    return true
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRequireFailureOf otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    guard gestureRecognizer === seamPan, !panStartedOnPill, panStartedInDetail else { return false }
    if otherGestureRecognizer === detail.interactivePopGestureRecognizer { return true }
    if #available(iOS 26.0, *), otherGestureRecognizer === detail.interactiveContentPopGestureRecognizer {
      return true
    }
    return false
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    gestureRecognizer === seamTap
  }

  func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard gestureRecognizer === seamPan, let surface = seamPan.view, isSplitterVisible(in: surface) else {
      return true
    }
    let rtl = split.view.effectiveUserInterfaceLayoutDirection == .rightToLeft
    return PadColumnSizing.shouldBeginSeamPan(
      translation: seamPan.translation(in: surface),
      velocity: seamPan.velocity(in: surface),
      startedOnVisiblePill: panStartedOnPill,
      startedInDetail: panStartedInDetail,
      canDetailPop: canDetailInteractivePop(),
      isRTL: rtl
    )
  }
}
