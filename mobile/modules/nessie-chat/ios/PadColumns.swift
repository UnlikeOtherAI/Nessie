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

/// The iPad's own columns. The leading one is a navigation stack of its own: the app's
/// sections, and over them the list of the open section, drawn from the rows the app core
/// publishes. For Inbox/Mail, an optional supplementary column (`320–380pt`) sits beside
/// the trailing detail stack.
/// Rulebook: docs/navigation/native-stack.md, "iPad".
@MainActor
final class PadColumns: NSObject, UINavigationControllerDelegate {
  struct Sections: Equatable {
    let items: [StackSection]
    let selected: String?
    let creation: [StackCreation]
    let creationLabel: String
    static let empty = Sections(items: [], selected: nil, creation: [], creationLabel: "")
  }

  private struct BarKey: Equatable {
    let bar: StackBar?
    let title: String?
    let creation: [StackCreation]
  }

  /// The sections outlive a stack view React mounts again.
  static var remembered = Sections.empty

  let split = UISplitViewController(style: .doubleColumn)
  let list = UINavigationController()
  let splitter = PadColumnSplitterView()
  unowned let detail: UINavigationController
  var onColumnResize: (() -> Void)?
  let supplementary = UINavigationController()
  let secondaryContainer: PadSecondaryContainer
  private(set) var supplementaryController: InboxScreenController?
  private let state = PadSectionsState()
  private let root = UIHostingController(rootView: AnyView(EmptyView()))
  let palette: ChatPalette
  let toShell: (_ id: String, _ value: String) -> Void
  /// The history controls under the list column (`PadColumnHistory.swift`).
  var history: StackHistory?
  private let command: (_ owner: String, _ revision: Int, _ id: String, _ value: String) -> Void
  private var sections = PadColumns.remembered
  private var screen: MenuScreenController?
  /// A section whose list reads its own rows.
  private var listPage: UIViewController?
  private(set) var homeController: HomeScreenController?
  private var menu: PhoneStackHost.Menu?
  private var listSection: String?
  private(set) var currentBounds: CGRect = .zero
  var activeWidth: CGFloat = PadColumnSizing.defaultWidth
  /// The person went back to the sections; the detail still stands where it was.
  private var browsing = false
  private(set) var signedIn = false
  private(set) var wide = true
  var resizeSession: PadColumnResizeSession?
  var panStartedOnPill = false
  var panStartedInDetail = false
  lazy var seamPan: UIPanGestureRecognizer = {
    let gesture = UIPanGestureRecognizer(target: self, action: #selector(handleSeamPan(_:)))
    gesture.cancelsTouchesInView = true
    gesture.delaysTouchesBegan = false
    gesture.delaysTouchesEnded = false
    gesture.delegate = self
    return gesture
  }()
  lazy var seamTap: UITapGestureRecognizer = {
    let gesture = UITapGestureRecognizer(target: self, action: #selector(handleSeamTap(_:)))
    gesture.cancelsTouchesInView = false
    gesture.delaysTouchesBegan = false
    gesture.delaysTouchesEnded = false
    gesture.delegate = self
    return gesture
  }()
  private var wanted: [UIViewController] = []
  private var settling: DispatchWorkItem?
  private var bar: StackBar?
  private var rootBar: BarKey?
  private var listBar: BarKey?
  private var barIdentityKey: (teamName: String, language: String) = ("", "")

  var activeSectionKey: String { sections.selected ?? listSection ?? "channels" }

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

  /// Signed out, the detail has the whole window. Signed in, the list stands beside the detail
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
  }

  func paletteChanged() {
    let listColor = UIColor(palette.list)
    let railColor = UIColor(palette.rail)
    split.view.backgroundColor = listColor
    root.viewIfLoaded?.backgroundColor = railColor
    homeController?.updateSurface(listColor, rail: railColor)
    screen?.updateSurface(listColor, rail: railColor)
    splitter.applyPalette(palette)
    styleHistoryBar()
    for controller in list.viewControllers { decorate(controller) }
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

  // MARK: - What the core says

  func show(_ next: Sections) {
    let moved = next.selected != sections.selected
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

  /// The open section has a list of its own, or has none.
  func setList(section: String?, page: UIViewController? = nil) {
    if listPage !== page {
      listPage = page
      listBar = nil
    }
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
    menu = next
    // The list on screen takes its newer rows at once; another section's list waits for the column to move.
    if let screen, screen.menuID == next.model.id {
      screen.update(next)
    }
    settleSoon()
  }

  func setBar(_ next: StackBar?) {
    bar = next
    refreshBars()
  }

  /// The core named a route: someone is signed in, and a list that came over the detail has been used.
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

  /// The Channels list of the last run, up at once on a cold launch.
  func showCachedHome(_ controller: HomeScreenController) {
    signedIn = true
    listSection = "channels"
    browsing = false
    sections = Sections(
      items: sections.items,
      selected: "channels",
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

  /// Signed out.
  func reset() {
    cancelActiveResize()
    settling?.cancel()
    settling = nil
    menu = nil
    listPage = nil
    listSection = nil
    browsing = false
    screen = nil
    homeController?.dispose()
    homeController = nil
    listBar = nil
    signedIn = false
    setHistory(nil)
    setSupplementary(nil)
    wanted = [root]
    list.setViewControllers([root], animated: false)
    arrange()
  }

  /// Evicts off-screen column controllers and pauses home SSE/timers when backgrounded or under memory pressure.
  func trimForMemory(background: Bool) {
    let visibleList = Set(list.viewControllers.map(ObjectIdentifier.init))
    if let currentScreen = screen, !visibleList.contains(ObjectIdentifier(currentScreen)) {
      currentScreen.dispose()
      screen = nil
    }
    if let currentList = listPage, !visibleList.contains(ObjectIdentifier(currentList)) {
      listPage = nil
    }
    if let currentHome = homeController {
      if !visibleList.contains(ObjectIdentifier(currentHome)) {
        currentHome.dispose()
        homeController = nil
      } else if background {
        currentHome.store.pauseForBackground()
      }
    }
    if !secondaryContainer.showsSupplementary, let extra = supplementaryController {
      extra.dispose()
      supplementaryController = nil
      if !supplementary.viewControllers.isEmpty {
        supplementary.setViewControllers([], animated: false)
      }
    }
  }

  // MARK: - The list column

  private func choose(_ key: String) {
    browsing = false
    if state.selected != key { state.selected = key }
    toShell("section", key)
    // The section that is already open shows its list at once. Another waits for the core to arrive there.
    if key == sections.selected { settle() }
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
    let showsList = signedIn && listSection != nil && !browsing
    var next: [UIViewController] = [root]
    if showsList {
      if listSection == "channels", let homeController {
        next.append(homeController)
      } else if let listPage {
        next.append(listPage)
      } else {
        if screen == nil || (menu != nil && screen?.menuID != nil && screen?.menuID != menu?.model.id) {
          screen = MenuScreenController(address: "", palette: palette) {
            [weak self] owner, revision, id, value in self?.command(owner, revision, id, value)
          }
          listBar = nil
        }
        if let menu, let screen, screen.menuID == nil || screen.menuID == menu.model.id {
          screen.update(menu)
        }
        if let screen { next.append(screen) }
      }
    }
    refreshBars()
    let current = list.viewControllers
    if current.elementsEqual(next, by: { $0 === $1 }) {
      wanted = next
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
  }

  private func refreshBars() {
    let press: (String) -> Void = { [weak self] id in self?.toShell("bar", id) }
    let top = BarKey(bar: bar, title: nil, creation: [])
    if top != rootBar {
      rootBar = top
      StackBarBuilder.applyColumn(
        bar, title: nil, team: true, extra: nil, to: root, palette: palette, press: press)
    }
    let target: UIViewController? = (listSection == "channels" && homeController != nil)
      ? homeController : listPage ?? screen
    guard let target else { return }
    let title: String?
    if target === homeController {
      title = sections.items.first { $0.key == "channels" }?.title ?? L("Channels")
    } else {
      let label = listPage == nil ? screen?.state.snapshot?.model.label : nil
      title = label ?? sections.items.first { $0.key == sections.selected }?.title
    }
    // New conversations, channels and projects start from the Channels list, as on an iPhone.
    let creation = sections.selected == "channels" ? sections.creation : []
    let key = BarKey(bar: bar, title: title, creation: creation)
    guard key != listBar else { return }
    listBar = key
    StackBarBuilder.applyColumn(
      bar, title: title, team: false, extra: creationItem(creation), to: target, palette: palette, press: press)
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
  }
}
