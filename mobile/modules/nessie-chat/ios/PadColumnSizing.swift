import CoreGraphics
import Foundation

/// Geometry, bounds, and per-section persistence for the iPad split-column divider.
struct PadColumnSizing {
  static let defaultWidth: CGFloat = 320
  static let minWidth: CGFloat = 240
  static let minDetailWidth: CGFloat = 360
  static let maxCap: CGFloat = 520
  static let maxFraction: CGFloat = 0.45
  static let autoHideDelay: TimeInterval = 4.0
  static let accessibilityStep: CGFloat = 24

  static let hitWidth: CGFloat = 28
  static let hitHalfWidth: CGFloat = 14
  static let tapHalfWidth: CGFloat = 6
  static let hoverHalfWidth: CGFloat = 4
  static let pillSize = CGSize(width: 26, height: 46)
  static let pillHitOutset: CGFloat = 2

  static func normalizedSection(_ section: String?) -> String {
    let clean = (section ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    return clean.isEmpty ? "channels" : clean
  }

  static func bounds(for totalWidth: CGFloat) -> ClosedRange<CGFloat> {
    let upper = max(
      minWidth,
      min(maxCap, max(380, floor(totalWidth * maxFraction)), totalWidth - minDetailWidth)
    )
    return minWidth...upper
  }

  static func clamp(_ width: CGFloat, totalWidth: CGFloat) -> CGFloat {
    let range = bounds(for: totalWidth)
    return min(max(width, range.lowerBound), range.upperBound)
  }

  static func storageKey(section: String?) -> String {
    "nessie.pad.sidebarFraction." + normalizedSection(section)
  }

  static func resolvedWidth(storedFraction: Double?, totalWidth: CGFloat) -> CGFloat {
    if let storedFraction, storedFraction.isFinite, storedFraction > 0 {
      return clamp(round(CGFloat(storedFraction) * totalWidth), totalWidth: totalWidth)
    }
    return clamp(defaultWidth, totalWidth: totalWidth)
  }

  static func fraction(for width: CGFloat, totalWidth: CGFloat) -> Double {
    guard totalWidth > 0 else { return Double(defaultWidth / 1024.0) }
    return Double(clamp(width, totalWidth: totalWidth) / totalWidth)
  }

  static func pillHitRect(in bounds: CGRect) -> CGRect {
    let width = pillSize.width + pillHitOutset * 2
    let height = pillSize.height + pillHitOutset * 2
    return CGRect(
      x: bounds.midX - width / 2,
      y: bounds.midY - height / 2,
      width: width,
      height: height
    )
  }

  static func splitterClaimsPoint(
    _ point: CGPoint,
    in bounds: CGRect,
    isPillVisible: Bool,
    isHoverEvent: Bool
  ) -> Bool {
    guard bounds.contains(point) else { return false }
    if isPillVisible && pillHitRect(in: bounds).contains(point) { return true }
    if isHoverEvent { return abs(point.x - bounds.midX) <= hoverHalfWidth }
    return false
  }

  static func shouldBeginSeamPan(
    translation: CGPoint,
    velocity: CGPoint,
    startedOnVisiblePill: Bool,
    startedInDetail: Bool,
    canDetailPop: Bool,
    isRTL: Bool
  ) -> Bool {
    let useTranslation = hypot(translation.x, translation.y) >= 0.5
    let dx = useTranslation ? translation.x : velocity.x
    let dy = useTranslation ? translation.y : velocity.y
    if !startedOnVisiblePill {
      guard abs(dx) > abs(dy) * 1.15, abs(dx) > 0 else { return false }
      if startedInDetail && canDetailPop {
        let popDelta = isRTL ? -dx : dx
        if popDelta >= 0 { return false }
      }
    }
    return true
  }
}

struct PadColumnResizeSession: Equatable {
  let sectionKey: String
  let startWidth: CGFloat

  init(section: String?, startWidth: CGFloat) {
    self.sectionKey = PadColumnSizing.normalizedSection(section)
    self.startWidth = startWidth
  }

  func matches(currentSection: String?) -> Bool {
    sectionKey == PadColumnSizing.normalizedSection(currentSection)
  }

  func commitStorageKey(endedNormally: Bool, currentSection: String?) -> String? {
    guard endedNormally, matches(currentSection: currentSection) else { return nil }
    return PadColumnSizing.storageKey(section: sectionKey)
  }
}
