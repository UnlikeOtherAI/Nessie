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
    .background(palette.list.ignoresSafeArea(edges: .bottom))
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

@MainActor
private final class PadSecondaryContainer: UIViewController {
  private static let widthStorageKey = "nessie.pad.mailListWidth"

  let supplementary: UINavigationController
  let detail: UINavigationController
  let divider = UIView()
  private let dragHandle = UIView()
  private var customWidth: CGFloat?
  private var dragStartWidth: CGFloat = 0
  private var lastTripleAvailable: Bool?
  var onTripleColumnChanged: ((Bool) -> Void)?
  var showsSupplementary = false {
    didSet {
      guard oldValue != showsSupplementary else { return }
      viewIfLoaded?.setNeedsLayout()
    }
  }

  init(supplementary: UINavigationController, detail: UINavigationController, palette: ChatPalette) {
    self.supplementary = supplementary
    self.detail = detail
    if let saved = UserDefaults.standard.object(forKey: Self.widthStorageKey) as? Double {
      self.customWidth = CGFloat(saved)
    }
    super.init(nibName: nil, bundle: nil)
    divider.backgroundColor = UIColor(palette.divider)
    dragHandle.backgroundColor = .clear
    let pan = UIPanGestureRecognizer(target: self, action: #selector(handleSplitterPan(_:)))
    dragHandle.addGestureRecognizer(pan)
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
    addChild(supplementary)
    view.addSubview(supplementary.view)
    supplementary.didMove(toParent: self)
    view.addSubview(divider)
    addChild(detail)
    view.addSubview(detail.view)
    detail.didMove(toParent: self)
    view.addSubview(dragHandle)
  }

  private func clampedWidth(for totalWidth: CGFloat) -> CGFloat {
    let minWidth: CGFloat = 280
    let maxWidth = max(minWidth, min(460, totalWidth - 320))
    let fallback = min(380, max(320, floor(totalWidth * 0.36)))
    return min(maxWidth, max(minWidth, customWidth ?? fallback))
  }

  @objc private func handleSplitterPan(_ gesture: UIPanGestureRecognizer) {
    let totalWidth = view.bounds.width
    guard totalWidth >= 620 else { return }
    let rtl = view.effectiveUserInterfaceLayoutDirection == .rightToLeft
    switch gesture.state {
    case .began:
      dragStartWidth = supplementary.view.frame.width > 0 ? supplementary.view.frame.width : clampedWidth(for: totalWidth)
    case .changed:
      let rawDelta = gesture.translation(in: view).x
      let delta = rtl ? -rawDelta : rawDelta
      let minWidth: CGFloat = 280
      let maxWidth = max(minWidth, min(460, totalWidth - 320))
      customWidth = min(maxWidth, max(minWidth, dragStartWidth + delta))
      view.setNeedsLayout()
      view.layoutIfNeeded()
    case .ended, .cancelled, .failed:
      if let customWidth {
        UserDefaults.standard.set(Double(customWidth), forKey: Self.widthStorageKey)
      }
    default:
      break
    }
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    let bounds = view.bounds
    let available = bounds.width >= 620
    let useTriple = showsSupplementary && available
    if lastTripleAvailable != available {
      lastTripleAvailable = available
      DispatchQueue.main.async { [weak self] in
        self?.onTripleColumnChanged?(available)
      }
    }
    supplementary.view.isHidden = !useTriple
    divider.isHidden = !useTriple
    dragHandle.isHidden = !useTriple
    if useTriple {
      let supWidth = clampedWidth(for: bounds.width)
      supplementary.view.frame = CGRect(x: 0, y: 0, width: supWidth, height: bounds.height)
      divider.frame = CGRect(x: supWidth, y: 0, width: 1, height: bounds.height)
      dragHandle.frame = CGRect(x: supWidth - 5.5, y: 0, width: 12, height: bounds.height)
      detail.view.frame = CGRect(
        x: supWidth + 1,
        y: 0,
        width: max(0, bounds.width - supWidth - 1),
        height: bounds.height
      )
    } else {
      detail.view.frame = bounds
    }
  }
}

/// The iPad's own columns. The leading one is a navigation stack of its own: the app's
/// sections, and over them the list of the section the page stands in, drawn from the rows
/// the page publishes. For Inbox/Mail, an optional supplementary column (`320–380pt`) sits beside
/// the trailing detail stack.
/// Rulebook: docs/navigation/native-stack.md, "iPad".
@MainActor
final class PadColumns: NSObject, UINavigationControllerDelegate, UIGestureRecognizerDelegate {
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
  let supplementary = UINavigationController()
  private let secondaryContainer: PadSecondaryContainer
  private(set) var supplementaryController: InboxScreenController?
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
  /// The section the person chose, whose list is up before the page has arrived there.
  private var chosen: Choice?
  private struct Choice {
    let key: String
    let leaving: String?
    let expiry: DispatchWorkItem
  }
  /// A section's rows as they were last time, and where new ones are kept.
  var keptRows: (String) -> MenuColumn? = { _ in nil }
  var keepRows: (String, PhoneStackHost.Menu) -> Void = { _, _ in }
  private var signedIn = false
  private var covered = false
  private var wide = true
  private var resizeSession: PadColumnResizeSession?
  private var panStartedOnPill = false
  private var panStartedInDetail = false
  private lazy var seamPan: UIPanGestureRecognizer = {
    let gesture = UIPanGestureRecognizer(target: self, action: #selector(handleSeamPan(_:)))
    gesture.cancelsTouchesInView = true
    gesture.delaysTouchesBegan = false
    gesture.delaysTouchesEnded = false
    gesture.delegate = self
    return gesture
  }()
  private lazy var seamTap: UITapGestureRecognizer = {
    let gesture = UITapGestureRecognizer(target: self, action: #selector(handleSeamTap(_:)))
    gesture.cancelsTouchesInView = false
    gesture.delaysTouchesBegan = false
    gesture.delaysTouchesEnded = false
    gesture.delegate = self
    return gesture
  }()
  private var wanted: [UIViewController] = []
  private var settling: DispatchWorkItem?
  private var shellBar: StackBar?
  private var rootBar: BarKey?
  private var listBar: BarKey?
  private var barIdentityKey: (teamName: String, language: String) = ("", "")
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
    self.secondaryContainer = PadSecondaryContainer(supplementary: supplementary, detail: detail, palette: palette)
    super.init()
    root.rootView = AnyView(LocalizedChatRoot(
      palette: palette,
      content: PadSectionsView(state: state) { [weak self] key in self?.choose(key) }))
    root.navigationItem.backButtonDisplayMode = .minimal
    root.view.backgroundColor = UIColor(palette.rail)
    wanted = [root]
    list.setViewControllers([root], animated: false)
    list.delegate = self
    split.setViewController(list, for: .primary)
    split.setViewController(secondaryContainer, for: .secondary)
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

  func attachGestures(to surface: UIView) {
    if seamPan.view !== surface {
      seamPan.view?.removeGestureRecognizer(seamPan)
      surface.addGestureRecognizer(seamPan)
    }
    if seamTap.view !== surface {
      seamTap.view?.removeGestureRecognizer(seamTap)
      surface.addGestureRecognizer(seamTap)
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
    } else if let session = resizeSession, session.matches(currentSection: activeSectionKey) {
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

  private func isSplitterVisible(in surface: UIView) -> Bool {
    signedIn && wide && !covered && split.displayMode == .oneBesideSecondary && surface.bounds.width >= 700
  }

  private func seamX(in surface: UIView) -> CGFloat {
    let rtl = split.view.effectiveUserInterfaceLayoutDirection == .rightToLeft
    let secondary: UIView = secondaryContainer.view
    let frame = secondary.isDescendant(of: surface) ? secondary.convert(secondary.bounds, to: surface) : .zero
    if frame.width > 0 {
      return rtl ? frame.maxX : frame.minX
    }
    let col = split.primaryColumnWidth > 0 ? split.primaryColumnWidth : activeWidth
    return rtl ? surface.bounds.width - col : col
  }

  private func topY(in surface: UIView) -> CGFloat {
    detail.isNavigationBarHidden
      ? surface.safeAreaInsets.top
      : detail.navigationBar.convert(detail.navigationBar.bounds, to: surface).maxY
  }

  private func canDetailInteractivePop() -> Bool {
    guard detail.viewControllers.count > 1, detail.transitionCoordinator == nil, !covered,
          let pop = detail.interactivePopGestureRecognizer, pop.isEnabled else {
      return false
    }
    return pop.delegate?.gestureRecognizerShouldBegin?(pop) ?? true
  }

  private func cancelActiveResize() {
    guard resizeSession != nil || splitter.isActivelyResizing else { return }
    resizeSession = nil
    splitter.hideImmediately()
    if seamPan.state == .began || seamPan.state == .changed {
      seamPan.isEnabled = false
      seamPan.isEnabled = true
    }
  }

  @objc private func handleSeamTap(_ gesture: UITapGestureRecognizer) {
    guard gesture.state == .ended else { return }
    splitter.revealAndScheduleHide()
  }

  @objc private func handleSeamPan(_ gesture: UIPanGestureRecognizer) {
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

  var canShowSupplementary: Bool {
    let secondaryWidth = secondaryContainer.viewIfLoaded?.bounds.width ?? 0
    if secondaryWidth > 0 { return secondaryWidth >= 620 }
    let totalWidth = split.view.bounds.width
    let primaryWidth = wide ? split.preferredPrimaryColumnWidth : 0
    return (totalWidth - primaryWidth) >= 620
  }

  var onSupplementaryAvailabilityChanged: ((Bool) -> Void)? {
    get { secondaryContainer.onTripleColumnChanged }
    set { secondaryContainer.onTripleColumnChanged = newValue }
  }

  func setSupplementary(_ controller: InboxScreenController?) {
    guard let controller else {
      supplementaryController = nil
      secondaryContainer.showsSupplementary = false
      if !supplementary.viewControllers.isEmpty {
        supplementary.setViewControllers([], animated: false)
      }
      return
    }
    if supplementaryController !== controller {
      supplementaryController = controller
      supplementary.setViewControllers([controller], animated: false)
    }
    secondaryContainer.showsSupplementary = true
    applyCover()
  }

  func paletteChanged() {
    let listColor = UIColor(palette.list)
    let railColor = UIColor(palette.rail)
    split.view.backgroundColor = listColor
    root.viewIfLoaded?.backgroundColor = railColor
    homeController?.updateSurface(listColor, rail: railColor)
    screen?.updateSurface(listColor, rail: railColor)
    splitter.applyPalette(palette)
    secondaryContainer.divider.backgroundColor = UIColor(palette.divider)
    supplementaryController?.updateSurface(UIColor(palette.surface), rail: railColor)
    let nextIdentity = (palette.values["teamName"] ?? "", palette.values["language"] ?? "")
    if nextIdentity != barIdentityKey {
      barIdentityKey = nextIdentity
      rootBar = nil
      listBar = nil
      refreshBars()
    }
  }

  /// A dialog the page opened belongs to the detail, and a section's list waits behind it:
  /// its rows are the page's own, and the page takes no press while a dialog is up. The
  /// sections stay in use, so choosing one leaves Search or a menu the way a tab does.
  func setEnabled(_ enabled: Bool) {
    covered = !enabled
    if covered { cancelActiveResize() }
    applyCover()
    onColumnResize?()
  }

  private func applyCover() {
    let waits = covered && list.viewControllers.count > 1
    if list.view.isUserInteractionEnabled == waits { list.view.isUserInteractionEnabled = !waits }
    list.view.alpha = waits ? 0.55 : 1
    let waitsSupplementary = covered && secondaryContainer.showsSupplementary
    if supplementary.view.isUserInteractionEnabled == waitsSupplementary {
      supplementary.view.isUserInteractionEnabled = !waitsSupplementary
    }
    supplementary.view.alpha = waitsSupplementary ? 0.55 : 1
  }

  // MARK: - What the shell and the page say

  func show(_ next: Sections) {
    let moved = next.selected != sections.selected || next.current != sections.current
    sections = next
    if state.items != next.items { state.items = next.items }
    if state.selected != next.selected { state.selected = next.selected }
    if moved {
      browsing = false
      if let session = resizeSession, !session.matches(currentSection: activeSectionKey) {
        cancelActiveResize()
      }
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
      if let session = resizeSession, !session.matches(currentSection: activeSectionKey) {
        cancelActiveResize()
      }
      applyColumnWidth(explicit: nil, persist: false)
      onColumnResize?()
    } else {
      listSection = section
    }
    settleSoon()
  }

  func show(_ next: PhoneStackHost.Menu) {
    // The section the page is leaving says its last word while the chosen one is up already.
    if let leaving = chosen?.leaving, leaving == next.routeKey { return }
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

  /// Show the cached native Channels menu immediately on cold launch on iPad
  /// while the WebView stays unmounted until after the splash fades out.
  func showCachedHome(_ controller: HomeScreenController) {
    signedIn = true
    listSection = "channels"
    browsing = false
    sections = Sections(
      items: sections.items,
      selected: "channels",
      current: "channels",
      creation: sections.creation,
      creationLabel: sections.creationLabel
    )
    state.selected = "channels"
    homeController?.dispose()
    homeController = controller
    listBar = nil
    arrange()
    settle()
  }

  /// Signed out, loading or between documents.
  func reset() {
    endChoice()
    cancelActiveResize()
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
    setSupplementary(nil)
    wanted = [root]
    list.setViewControllers([root], animated: false)
    arrange()
  }

  // MARK: - The list column

  private func choose(_ key: String) {
    browsing = false
    if state.selected != key { state.selected = key }
    toShell("section", key)
    // The section the page already stands in opens at once, and so does one whose rows are known.
    // Any other waits for the page to arrive there.
    endChoice()
    let leaving = menu?.routeKey
    if key == sections.selected, key == sections.current {
      settle()
    } else if key == "channels" ? homeController != nil : keep(key) {
      let expiry = DispatchWorkItem { [weak self] in
        self?.chosen = nil
        self?.settle()
      }
      chosen = Choice(key: key, leaving: leaving, expiry: expiry)
      DispatchQueue.main.asyncAfter(deadline: .now() + 4, execute: expiry)
      settle()
    }
  }

  private func endChoice() {
    chosen?.expiry.cancel()
    chosen = nil
  }

  /// Put a section's own rows in the column, without the page. False when none are known.
  private func keep(_ key: String) -> Bool {
    guard let rows = keptRows(key) else { return false }
    let next = menuScreen()
    next.restore(rows)
    screen = next
    menu = nil
    listBar = nil
    return true
  }

  private func menuScreen() -> MenuScreenController {
    let command: MenuScreenController.Command = { [weak self] owner, revision, id, value in
      self?.command(owner, revision, id, value)
    }
    let next = MenuScreenController(
      routeKey: menu?.routeKey ?? "", address: "", palette: palette, command: command)
    next.open = { [weak self] address in self?.toShell("open", address) }
    return next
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
    if let key = chosen?.key, key == listSection, key == sections.selected, key == sections.current { endChoice() }
    let section = chosen?.key ?? listSection
    let showsList = signedIn && section != nil && !browsing && (chosen != nil || sections.selected == sections.current)
    var next: [UIViewController] = [root]
    if showsList {
      if section == "channels", let homeController {
        next.append(homeController)
      } else {
        if screen == nil || (menu != nil && screen?.menuID != nil && screen?.menuID != menu?.model.id) {
          screen = menuScreen()
          listBar = nil
        }
        if let menu, let screen, screen.menuID == nil || screen.menuID == menu.model.id {
          screen.update(owner: menu.owner, routeKey: menu.routeKey, revision: menu.revision, model: menu.model)
          if let section, menu.model.isSettled { keepRows(section, menu) }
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
    let section = chosen?.key ?? listSection
    let target: UIViewController? = (section == "channels" && homeController != nil) ? homeController : screen
    guard let target else { return }
    let title: String?
    if target === homeController {
      title = sections.items.first { $0.key == "channels" }?.title ?? L("Channels")
    } else {
      title = screen?.state.snapshot?.model.label ?? sections.items.first { $0.key == sections.current }?.title
    }
    // New conversations, channels and projects start from the Channels list, as on an iPhone.
    let creation = (chosen?.key ?? sections.current) == "channels" ? sections.creation : []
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
