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
    let clean = (section ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    return "nessie.pad.sidebarFraction." + (clean.isEmpty ? "channels" : clean)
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
}
