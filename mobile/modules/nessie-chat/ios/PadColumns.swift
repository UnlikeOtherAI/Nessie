import Combine
import SwiftUI
import UIKit

/// One row of the iPad's sections column (`mobile/src/lib/native-stack.ts`).
struct StackSection: Decodable, Equatable, Identifiable {
  let key, title, symbol: String
  let badge: Int
  var id: String { key }
}

/// One thing the iPad's list column offers to create.
struct StackCreation: Decodable, Equatable {
  let id, label, symbol: String
}

final class PadSectionsState: ObservableObject {
  @Published var items: [StackSection] = []
  @Published var selected: String?
}

/// The app's sections, the ones an iPhone offers in its tab bar: the top of the iPad's list column.
private struct PadSectionsView: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var state: PadSectionsState
  let open: (String) -> Void

  var body: some View {
    ScrollView {
      LazyVStack(spacing: 2) {
        ForEach(state.items) { item in row(item) }
      }
      .padding(.horizontal, 10)
      .padding(.vertical, 8)
    }
    .background(palette.list.ignoresSafeArea())
    .environment(\.colorScheme, palette.listScheme)
    .accessibilityIdentifier("nessie.interface.sections")
  }

  private func row(_ item: StackSection) -> some View {
    let selected = item.key == state.selected
    return Button {
      open(item.key)
    } label: {
      HStack(spacing: 12) {
        Image(systemName: item.symbol)
          .font(.body.weight(.medium))
          .frame(width: 28)
        Text(item.title)
          .font(.body.weight(selected ? .semibold : .regular))
          .lineLimit(1)
        Spacer(minLength: 8)
        if item.badge > 0 {
          Text(item.badge > 99 ? "99+" : String(item.badge))
            .font(.caption.weight(.semibold))
            .monospacedDigit()
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .foregroundStyle(palette.onAccent)
            .background(Capsule().fill(palette.accent))
        }
      }
      .foregroundStyle(palette.ink)
      .padding(.horizontal, 12)
      .frame(minHeight: 48)
      .background(
        RoundedRectangle(cornerRadius: 10, style: .continuous)
          .fill(selected ? palette.ink.opacity(0.12) : Color.clear)
      )
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(selected ? .isSelected : [])
  }
}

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

/// The iPad's own columns. The leading one is a navigation stack of its own: the app's
/// sections, and over them the list of the section the page stands in, drawn from the rows
/// the page publishes. The trailing one is the navigation stack every screen is pushed on
/// (`PhoneStackHost`), exactly as on an iPhone.
///
/// The page still decides where a press leads. It keeps its own two-column layout with its
/// list column out of sight, so the document shows the detail and nothing else.
/// Rulebook: docs/navigation/native-stack.md, "iPad".
@MainActor
final class PadColumns: NSObject, UINavigationControllerDelegate {
  struct Sections: Equatable {
    let items: [StackSection]
    /// The section the person chose, and the one the page stands in. They differ while the
    /// page is on its way to the first, and while Search is open over the second.
    let selected, current: String?
    let creation: [StackCreation]
    let creationLabel: String
    static let empty = Sections(items: [], selected: nil, current: nil, creation: [], creationLabel: "")
  }

  private struct BarKey: Equatable {
    let bar: StackBar?
    let title: String?
    let creation: [StackCreation]
  }

  /// Only the shell sends the sections, so they outlive a stack view React mounts again.
  static var remembered = Sections.empty

  /// Beside a list column the page counts a section's root and its details as one floor,
  /// which its registry numbers 1 (`surfaceScreen` in the admin). Anything deeper is pushed.
  static let floorDepth = 1

  let split = UISplitViewController(style: .doubleColumn)
  let list = UINavigationController()
  let splitter = PadColumnSplitterView()
  private unowned let detail: UINavigationController
  var onColumnResize: (() -> Void)?
  private let state = PadSectionsState()
  private let root = UIHostingController(rootView: AnyView(EmptyView()))
  private let palette: ChatPalette
  private let toShell: (_ id: String, _ value: String) -> Void
  private let command: (_ owner: String, _ revision: Int, _ id: String, _ value: String) -> Void
  private var sections = PadColumns.remembered
  private var screen: MenuScreenController?
  private(set) var homeController: HomeScreenController?
  private var menu: PhoneStackHost.Menu?
  private var listSection: String?
  private var currentBounds: CGRect = .zero
  private var activeWidth: CGFloat = PadColumnSizing.defaultWidth
  /// The person went back to the sections; the page still stands where it was.
  private var browsing = false
  private var signedIn = false
  private var covered = false
  private var wide = true
  private var wanted: [UIViewController] = []
  private var settling: DispatchWorkItem?
  private var shellBar: StackBar?
  private var rootBar: BarKey?
  private var listBar: BarKey?
  var shellActions: StackBarActions?

  private var activeSectionKey: String {
    sections.current ?? sections.selected ?? listSection ?? "channels"
  }

  /// The row the person pressed last: the name of the screen it opens, before that screen says so.
  var pressedTitle: String? { screen?.pressedTitle }

  init(
    detail: UINavigationController, palette: ChatPalette,
    shell: @escaping (_ id: String, _ value: String) -> Void,
    command: @escaping (_ owner: String, _ revision: Int, _ id: String, _ value: String) -> Void
  ) {
    self.detail = detail
    self.palette = palette
    toShell = shell
    self.command = command
    super.init()
    root.rootView = AnyView(LocalizedChatRoot(
      palette: palette,
      content: PadSectionsView(state: state) { [weak self] key in self?.choose(key) }))
    root.navigationItem.backButtonDisplayMode = .minimal
    wanted = [root]
    list.setViewControllers([root], animated: false)
    list.delegate = self
    split.setViewController(list, for: .primary)
    split.setViewController(detail, for: .secondary)
    split.preferredPrimaryColumnWidth = PadColumnSizing.defaultWidth
    split.minimumPrimaryColumnWidth = PadColumnSizing.minWidth
    split.maximumPrimaryColumnWidth = PadColumnSizing.maxCap
    split.primaryBackgroundStyle = .none
    split.presentsWithGesture = false
    split.preferredSplitBehavior = .tile
    split.preferredDisplayMode = .secondaryOnly
    split.view.backgroundColor = .clear
    state.items = sections.items
    state.selected = sections.selected
    splitter.applyPalette(palette)
    splitter.currentWidth = { [weak self] in self?.activeWidth ?? PadColumnSizing.defaultWidth }
    splitter.onDrag = { [weak self] next in
      guard let self else { return }
      UIView.performWithoutAnimation {
        self.applyColumnWidth(explicit: next, persist: false)
        self.split.view.setNeedsLayout()
        self.split.view.layoutIfNeeded()
      }
      self.onColumnResize?()
    }
    splitter.onCommit = { [weak self] in
      guard let self, self.currentBounds.width > 0 else { return }
      let fraction = PadColumnSizing.fraction(for: self.activeWidth, totalWidth: self.currentBounds.width)
      UserDefaults.standard.set(fraction, forKey: PadColumnSizing.storageKey(section: self.activeSectionKey))
    }
    splitter.onStep = { [weak self] delta in
      guard let self else { return }
      UIView.performWithoutAnimation {
        self.applyColumnWidth(explicit: self.activeWidth + delta, persist: true)
        self.split.view.setNeedsLayout()
        self.split.view.layoutIfNeeded()
      }
      self.onColumnResize?()
    }
  }

  // MARK: - Hosting

  /// A narrow window keeps the same two columns, the list over the detail, rather than
  /// folding them into the one stack a compact width would otherwise get.
  func attached(to parent: UIViewController) {
    if #available(iOS 17.0, *) {
      split.traitOverrides.horizontalSizeClass = .regular
    } else {
      parent.setOverrideTraitCollection(UITraitCollection(horizontalSizeClass: .regular), forChild: split)
    }
  }

  func layout(_ bounds: CGRect) {
    currentBounds = bounds
    if split.view.frame != bounds { split.view.frame = bounds }
    wide = bounds.width >= 700
    arrange()
  }

  /// Signed out, the page has the whole window. Signed in, the list stands beside the detail
  /// where there is room for both, and comes over it from the leading edge where there is not.
  private func arrange() {
    let behavior: UISplitViewController.SplitBehavior = wide ? .tile : .overlay
    if split.preferredSplitBehavior != behavior { split.preferredSplitBehavior = behavior }
    let mode: UISplitViewController.DisplayMode = signedIn && wide ? .oneBesideSecondary : .secondaryOnly
    if split.preferredDisplayMode != mode { split.preferredDisplayMode = mode }
    let gesture = signedIn && !wide
    if split.presentsWithGesture != gesture { split.presentsWithGesture = gesture }
    applyColumnWidth(explicit: nil, persist: false)
    onColumnResize?()
  }

  private func applyColumnWidth(explicit: CGFloat?, persist: Bool) {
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
    } else if splitter.isActivelyResizing {
      targetWidth = PadColumnSizing.clamp(activeWidth, totalWidth: totalWidth)
    } else {
      let stored = UserDefaults.standard.object(forKey: PadColumnSizing.storageKey(section: activeSectionKey)) as? Double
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

  func layoutSplitter(in surface: UIView) {
    let visible = signedIn && wide && !covered && split.displayMode == .oneBesideSecondary && surface.bounds.width >= 700
    guard visible else {
      splitter.hideImmediately()
      splitter.isHidden = true
      return
    }
    let rtl = split.view.effectiveUserInterfaceLayoutDirection == .rightToLeft
    let detailFrame = detail.view.isDescendant(of: surface) ? detail.view.convert(detail.view.bounds, to: surface) : .zero
    let seamX: CGFloat
    if detailFrame.width > 0 {
      seamX = rtl ? detailFrame.maxX : detailFrame.minX
    } else {
      let col = split.primaryColumnWidth > 0 ? split.primaryColumnWidth : activeWidth
      seamX = rtl ? surface.bounds.width - col : col
    }
    let topY = detail.isNavigationBarHidden
      ? surface.safeAreaInsets.top
      : detail.navigationBar.convert(detail.navigationBar.bounds, to: surface).maxY
    let frame = CGRect(
      x: seamX - PadColumnSplitterView.hitWidth / 2,
      y: topY,
      width: PadColumnSplitterView.hitWidth,
      height: max(0, surface.bounds.height - topY)
    )
    if splitter.frame != frame { splitter.frame = frame }
    if splitter.isHidden { splitter.isHidden = false }
    splitter.updateAccessibility(width: activeWidth, totalWidth: surface.bounds.width)
  }

  func paletteChanged() {
    split.view.backgroundColor = UIColor(palette.list)
    homeController?.updateSurface(UIColor(palette.list))
    splitter.applyPalette(palette)
    rootBar = nil
    listBar = nil
    refreshBars()
  }

  /// A dialog the page opened belongs to the detail, and a section's list waits behind it:
  /// its rows are the page's own, and the page takes no press while a dialog is up. The
  /// sections stay in use, so choosing one leaves Search or a menu the way a tab does.
  func setEnabled(_ enabled: Bool) {
    covered = !enabled
    applyCover()
    onColumnResize?()
  }

  private func applyCover() {
    let waits = covered && list.viewControllers.count > 1
    if list.view.isUserInteractionEnabled == waits { list.view.isUserInteractionEnabled = !waits }
    list.view.alpha = waits ? 0.55 : 1
  }

  // MARK: - What the shell and the page say

  func show(_ next: Sections) {
    let moved = next.selected != sections.selected || next.current != sections.current
    sections = next
    if state.items != next.items { state.items = next.items }
    if state.selected != next.selected { state.selected = next.selected }
    if moved {
      browsing = false
      applyColumnWidth(explicit: nil, persist: false)
      onColumnResize?()
    }
    settleSoon()
  }

  /// The section the page stands in has a list of its own, or has none.
  func setList(section: String?) {
    if listSection != section {
      browsing = false
      listSection = section
      applyColumnWidth(explicit: nil, persist: false)
      onColumnResize?()
    } else {
      listSection = section
    }
    settleSoon()
  }

  func show(_ next: PhoneStackHost.Menu) {
    menu = next
    // The list on screen takes its newer rows at once; another section's list waits for the column to move.
    if let screen, screen.menuID == next.model.id {
      screen.update(owner: next.owner, routeKey: next.routeKey, revision: next.revision, model: next.model)
    }
    settleSoon()
  }

  func setShell(bar: StackBar?) {
    shellBar = bar
    refreshBars()
  }

  /// The page named a route: someone is signed in, and a list that came over the detail has been used.
  func routed() {
    if !signedIn {
      signedIn = true
      arrange()
      DispatchQueue.main.async { [weak self] in self?.onColumnResize?() }
    }
    if !wide, split.displayMode != .secondaryOnly { split.hide(.primary) }
  }

  func setHome(_ next: HomeScreenController?) {
    guard homeController !== next else { return }
    homeController?.dispose()
    homeController = next
    listBar = nil
    settleSoon()
  }

  /// Signed out, loading or between documents.
  func reset() {
    settling?.cancel()
    settling = nil
    menu = nil
    listSection = nil
    browsing = false
    screen = nil
    homeController?.dispose()
    homeController = nil
    listBar = nil
    signedIn = false
    wanted = [root]
    list.setViewControllers([root], animated: false)
    arrange()
  }

  // MARK: - The list column

  private func choose(_ key: String) {
    browsing = false
    if state.selected != key { state.selected = key }
    toShell("section", key)
    // The section the page already stands in opens at once. Another waits for the page to arrive there.
    if key == sections.selected, key == sections.current { settle() }
  }

  /// One change of route says several things in a row (the route, its list, its section):
  /// the column moves once, after the last of them.
  private func settleSoon() {
    settling?.cancel()
    let work = DispatchWorkItem { [weak self] in self?.settle() }
    settling = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.06, execute: work)
  }

  private func settle() {
    settling?.cancel()
    settling = nil
    let showsList = signedIn && listSection != nil && !browsing && sections.selected == sections.current
    var next: [UIViewController] = [root]
    if showsList {
      if listSection == "channels", let homeController {
        next.append(homeController)
      } else {
        if screen == nil || (menu != nil && screen?.menuID != nil && screen?.menuID != menu?.model.id) {
          screen = MenuScreenController(routeKey: menu?.routeKey ?? "", address: "", palette: palette) {
            [weak self] owner, revision, id, value in self?.command(owner, revision, id, value)
          }
          listBar = nil
        }
        if let menu, let screen, screen.menuID == nil || screen.menuID == menu.model.id {
          screen.update(owner: menu.owner, routeKey: menu.routeKey, revision: menu.revision, model: menu.model)
        }
        if let screen { next.append(screen) }
      }
    }
    refreshBars()
    let current = list.viewControllers
    if current.elementsEqual(next, by: { $0 === $1 }) {
      wanted = next
      applyCover()
      return
    }
    // UIKit is still moving the column: decide again when it has stopped.
    guard list.transitionCoordinator == nil else {
      settleSoon()
      return
    }
    wanted = next
    let animated = list.view.window != nil
    if next.count == current.count {
      // Another section's list in this one's place.
      list.setViewControllers(next, animated: false)
    } else if next.count > current.count {
      list.pushViewController(next[next.count - 1], animated: animated)
    } else {
      list.popToRootViewController(animated: animated)
    }
    applyCover()
  }

  private func refreshBars() {
    guard let actions = shellActions else { return }
    let top = BarKey(bar: shellBar, title: nil, creation: [])
    if top != rootBar {
      rootBar = top
      StackBarBuilder.applyColumn(
        shellBar, title: nil, team: true, extra: nil, to: root, palette: palette, actions: actions)
    }
    let target: UIViewController? = (listSection == "channels" && homeController != nil) ? homeController : screen
    guard let target else { return }
    let title: String?
    if target === homeController {
      title = sections.items.first { $0.key == "channels" }?.title ?? L("Channels")
    } else {
      title = screen?.state.snapshot?.model.label ?? sections.items.first { $0.key == sections.current }?.title
    }
    // New conversations, channels and projects start from the Channels list, as on an iPhone.
    let creation = sections.current == "channels" ? sections.creation : []
    let key = BarKey(bar: shellBar, title: title, creation: creation)
    guard key != listBar else { return }
    listBar = key
    StackBarBuilder.applyColumn(
      shellBar, title: title, team: false, extra: creationItem(creation), to: target, palette: palette,
      actions: actions)
  }

  private func creationItem(_ creation: [StackCreation]) -> UIBarButtonItem? {
    guard !creation.isEmpty else { return nil }
    let children = creation.map { entry in
      UIAction(title: entry.label, image: UIImage(systemName: entry.symbol)) { [weak self] _ in
        self?.toShell("create", entry.id)
      }
    }
    let item = UIBarButtonItem(
      title: nil, image: UIImage(systemName: "plus"), primaryAction: nil, menu: UIMenu(children: children))
    item.accessibilityLabel = sections.creationLabel
    return item
  }

  // MARK: - UIKit

  func navigationController(_ controller: UINavigationController, didShow shown: UIViewController, animated: Bool) {
    // The person went back to the sections with the system's own control or gesture.
    if controller.viewControllers.count == 1, wanted.count > 1 {
      wanted = [root]
      browsing = true
    }
    applyCover()
  }
}
