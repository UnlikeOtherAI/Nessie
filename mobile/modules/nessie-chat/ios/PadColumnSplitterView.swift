import SwiftUI
import UIKit

/// Interactive column separator matching the web's `ColumnResizeHandle`: a 28pt touch target
/// centered on the column seam that reveals a pill handle on tap, hover, or drag and auto-hides
/// after 4 seconds on touch.
@MainActor
final class PadColumnSplitterView: UIView, UIPointerInteractionDelegate {
  private let pill = UIView()
  private let dots = (0..<3).map { _ in UIView() }
  var onStep: ((CGFloat) -> Void)?

  private(set) var isActivelyResizing = false
  private var isRevealed = false
  private var isHovering = false
  private var hideWork: DispatchWorkItem?
  private var panelFill = UIColor.secondarySystemBackground
  private var restingBorder = UIColor.separator
  private var restingDots = UIColor.secondaryLabel
  private var activeColor = UIColor.tintColor

  var isShown: Bool { isRevealed || isActivelyResizing || isHovering }

  override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    isExclusiveTouch = true

    pill.isUserInteractionEnabled = false
    pill.frame = CGRect(origin: .zero, size: PadColumnSizing.pillSize)
    pill.layer.cornerRadius = PadColumnSizing.pillSize.width / 2
    pill.layer.cornerCurve = .continuous
    pill.layer.borderWidth = 1
    pill.layer.shadowColor = UIColor.black.cgColor
    pill.layer.shadowOpacity = 0.18
    pill.layer.shadowRadius = 5
    pill.layer.shadowOffset = CGSize(width: 0, height: 3)

    let dotSize: CGFloat = 3
    let dotGap: CGFloat = 4
    let totalDotsHeight = CGFloat(dots.count) * dotSize + CGFloat(dots.count - 1) * dotGap
    let dotX = (PadColumnSizing.pillSize.width - dotSize) / 2
    let startY = (PadColumnSizing.pillSize.height - totalDotsHeight) / 2
    for (index, dot) in dots.enumerated() {
      dot.isUserInteractionEnabled = false
      dot.frame = CGRect(
        x: dotX,
        y: startY + CGFloat(index) * (dotSize + dotGap),
        width: dotSize,
        height: dotSize
      )
      dot.layer.cornerRadius = dotSize / 2
      pill.addSubview(dot)
    }
    addSubview(pill)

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

  override var accessibilityFrame: CGRect {
    get { UIAccessibility.convertToScreenCoordinates(PadColumnSizing.pillHitRect(in: bounds), in: self) }
    set {}
  }

  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    PadColumnSizing.splitterClaimsPoint(
      point,
      in: bounds,
      isPillVisible: isShown,
      isHoverEvent: event?.type == .hover
    )
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    pill.bounds = CGRect(origin: .zero, size: PadColumnSizing.pillSize)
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

  func revealAndScheduleHide() {
    reveal()
    scheduleHide()
  }

  func beginResize() {
    cancelHide()
    isActivelyResizing = true
    isRevealed = true
    updateAppearance(animated: true)
  }

  func endResize(keepRevealedBriefly: Bool) {
    if keepRevealedBriefly {
      isActivelyResizing = false
      updateAppearance(animated: true)
      scheduleHide()
    } else {
      hideImmediately()
    }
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
    let shown = isShown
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
      shape: .verticalBeam(length: PadColumnSizing.pillSize.height),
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
