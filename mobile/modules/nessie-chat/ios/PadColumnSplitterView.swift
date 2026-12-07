import SwiftUI
import UIKit

/// Interactive column separator matching the web's `ColumnResizeHandle`: a 28pt touch target
/// centered on the column seam that reveals a pill handle on tap, hover, or drag and auto-hides
/// after 4 seconds on touch.
@MainActor
final class PadColumnSplitterView: UIView, UIPointerInteractionDelegate {
  static let hitWidth: CGFloat = 28
  private static let pillSize = CGSize(width: 26, height: 46)
  private static let dotSize: CGFloat = 3
  private static let dotGap: CGFloat = 4

  var currentWidth: (() -> CGFloat)?
  var onDrag: ((CGFloat) -> Void)?
  var onCommit: (() -> Void)?
  var onStep: ((CGFloat) -> Void)?

  private(set) var isActivelyResizing = false

  private let pill = UIView()
  private let dots = (0..<3).map { _ in UIView() }
  private var isRevealed = false
  private var isHovering = false
  private var hideWork: DispatchWorkItem?
  private var panStartWidth: CGFloat = PadColumnSizing.defaultWidth
  private var panelFill = UIColor.secondarySystemBackground
  private var restingBorder = UIColor.separator
  private var restingDots = UIColor.secondaryLabel
  private var activeColor = UIColor.tintColor

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    isExclusiveTouch = true

    pill.isUserInteractionEnabled = false
    pill.frame = CGRect(origin: .zero, size: Self.pillSize)
    pill.layer.cornerRadius = Self.pillSize.width / 2
    pill.layer.cornerCurve = .continuous
    pill.layer.borderWidth = 1
    pill.layer.shadowColor = UIColor.black.cgColor
    pill.layer.shadowOpacity = 0.18
    pill.layer.shadowRadius = 5
    pill.layer.shadowOffset = CGSize(width: 0, height: 3)

    let totalDotsHeight = CGFloat(dots.count) * Self.dotSize + CGFloat(dots.count - 1) * Self.dotGap
    let dotX = (Self.pillSize.width - Self.dotSize) / 2
    let startY = (Self.pillSize.height - totalDotsHeight) / 2
    for (index, dot) in dots.enumerated() {
      dot.isUserInteractionEnabled = false
      dot.frame = CGRect(
        x: dotX,
        y: startY + CGFloat(index) * (Self.dotSize + Self.dotGap),
        width: Self.dotSize,
        height: Self.dotSize
      )
      dot.layer.cornerRadius = Self.dotSize / 2
      pill.addSubview(dot)
    }
    addSubview(pill)

    let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap))
    tap.cancelsTouchesInView = false
    addGestureRecognizer(tap)

    let pan = UIPanGestureRecognizer(target: self, action: #selector(handlePan(_:)))
    pan.cancelsTouchesInView = false
    addGestureRecognizer(pan)

    let hover = UIHoverGestureRecognizer(target: self, action: #selector(handleHover(_:)))
    addGestureRecognizer(hover)
    addInteraction(UIPointerInteraction(delegate: self))

    isAccessibilityElement = true
    accessibilityTraits = .adjustable
    accessibilityIdentifier = "nessie.pad.columnSplitter"
    accessibilityLabel = L("Resize sidebar")

    updateAppearance(animated: false)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { nil }

  override func layoutSubviews() {
    super.layoutSubviews()
    pill.bounds = CGRect(origin: .zero, size: Self.pillSize)
    pill.center = CGPoint(x: bounds.midX, y: bounds.midY)
  }

  func applyPalette(_ palette: ChatPalette) {
    panelFill = UIColor(palette.color("panel", default: palette.surface))
    restingBorder = UIColor(palette.color("borderStrong", default: palette.divider))
    restingDots = UIColor(palette.textMuted)
    activeColor = UIColor(palette.accent)
    accessibilityLabel = L("Resize sidebar")
    updateAppearance(animated: false)
  }

  func updateAccessibility(width: CGFloat, totalWidth: CGFloat) {
    let percent = Int(round(PadColumnSizing.fraction(for: width, totalWidth: totalWidth) * 100))
    accessibilityValue = "\(percent)%"
  }

  func reveal() {
    cancelHide()
    guard !isRevealed else { return }
    isRevealed = true
    updateAppearance(animated: true)
  }

  func hideImmediately() {
    cancelHide()
    isActivelyResizing = false
    isHovering = false
    guard isRevealed || pill.alpha > 0 else { return }
    isRevealed = false
    updateAppearance(animated: false)
  }

  private func scheduleHide() {
    cancelHide()
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.hideWork = nil
      guard !self.isActivelyResizing else { return }
      self.isRevealed = false
      self.updateAppearance(animated: true)
    }
    hideWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + PadColumnSizing.autoHideDelay, execute: work)
  }

  private func cancelHide() {
    hideWork?.cancel()
    hideWork = nil
  }

  private func updateAppearance(animated: Bool) {
    let shown = isRevealed || isActivelyResizing || isHovering
    let border = (isActivelyResizing ? activeColor : restingBorder).resolvedColor(with: traitCollection)
    let dotColor = (isActivelyResizing ? activeColor : restingDots).resolvedColor(with: traitCollection)
    let fill = panelFill.resolvedColor(with: traitCollection)
    let apply = {
      self.pill.backgroundColor = fill
      self.pill.layer.borderColor = border.cgColor
      for dot in self.dots { dot.backgroundColor = dotColor }
      self.pill.alpha = shown ? 1 : 0
      self.pill.transform = shown ? .identity : CGAffineTransform(scaleX: 0.8, y: 0.8)
    }
    if animated && !UIAccessibility.isReduceMotionEnabled {
      UIView.animate(
        withDuration: 0.15,
        delay: 0,
        options: [.beginFromCurrentState, .allowUserInteraction],
        animations: apply
      )
    } else {
      apply()
    }
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
    super.touchesBegan(touches, with: event)
    reveal()
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
    super.touchesEnded(touches, with: event)
    if !isActivelyResizing { scheduleHide() }
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
    super.touchesCancelled(touches, with: event)
    if !isActivelyResizing { scheduleHide() }
  }

  @objc private func handleTap() {
    reveal()
    scheduleHide()
  }

  @objc private func handlePan(_ gesture: UIPanGestureRecognizer) {
    switch gesture.state {
    case .began:
      panStartWidth = currentWidth?() ?? PadColumnSizing.defaultWidth
      isActivelyResizing = true
      isRevealed = true
      cancelHide()
      updateAppearance(animated: true)
    case .changed:
      let rawDx = gesture.translation(in: superview).x
      let dx = effectiveUserInterfaceLayoutDirection == .rightToLeft ? -rawDx : rawDx
      onDrag?(panStartWidth + dx)
    case .ended, .cancelled, .failed:
      isActivelyResizing = false
      onCommit?()
      updateAppearance(animated: true)
      scheduleHide()
    default:
      break
    }
  }

  @objc private func handleHover(_ gesture: UIHoverGestureRecognizer) {
    switch gesture.state {
    case .began, .changed:
      if !isHovering {
        isHovering = true
        updateAppearance(animated: true)
      }
    case .ended, .cancelled:
      if isHovering {
        isHovering = false
        updateAppearance(animated: true)
      }
    default:
      break
    }
  }

  func pointerInteraction(
    _ interaction: UIPointerInteraction,
    styleFor region: UIPointerRegion
  ) -> UIPointerStyle? {
    UIPointerStyle(
      shape: .verticalBeam(length: Self.pillSize.height),
      constrainedAxes: .horizontal
    )
  }

  override func accessibilityIncrement() {
    reveal()
    onStep?(PadColumnSizing.accessibilityStep)
    scheduleHide()
  }

  override func accessibilityDecrement() {
    reveal()
    onStep?(-PadColumnSizing.accessibilityStep)
    scheduleHide()
  }
}
