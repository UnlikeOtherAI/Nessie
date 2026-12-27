import Combine
import NessieChat
import NessieImmersive
import SwiftUI
import UIKit

/// Pure-UIKit root controller for the Nessie iOS app. Hosts `NessieChatSurfaceView`, the native
/// iPhone `UITabBar`, Family chrome, Team Picker, Sheet/Hold overlays, Launch Splash fade, and
/// lazily-mounted SwiftUI hosts so idle overlays consume zero memory and never intercept touches.
@MainActor
public final class NessieRootViewController: UIViewController, UITabBarDelegate {
  static let tabBarHeight: CGFloat = 49
  static let creationButtonSize: CGFloat = 56
  static let creationForms: Set<String> = [
    "/channels/new", "/compose/channel", "/compose/project", "/compose/ticket",
    "/compose/clients-contacts", "/compose/clients-list", "/compose/clients-channel", "/compose/clients-intro",
  ]

  let core: AppCore
  let stackSurface = NessieChatSurfaceView()
  let tabBar = UITabBar()
  var familyChromeView: NessieChatSurfaceView?
  var teamPickerView: NessieChatSurfaceView?
  var holdSurfaceView: NessieChatSurfaceView?
  var sheetAnchorView: NessieChatSurfaceView?
  var splashView: UIView?

  var modalHost: UIHostingController<ModalEntryOverlayView>?
  var creationHost: UIHostingController<CreationMenuOverlay>?
  var bannerToastHost: UIHostingController<BannerToastOverlayView>?
  var duoRailHost: UIHostingController<DuoTabRailView>?
  var dictationController: UIHostingController<DictationSheetView>?

  let iconRenderer = ProjectTabIconRenderer()
  var cancellables: Set<AnyCancellable> = []
  var keyboardOverlap: CGFloat = 0
  var displayedSheetKey: String?
  var displayedHoldOwner: String?
  var currentBarStyle: UIStatusBarStyle = .lightContent
  var displayedTabKeys: [String] = []
  var splashDismissed = false
  var creationExpanded = false
  var syncPending = false

  public init(core: AppCore) {
    self.core = core
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  public required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  public override var preferredStatusBarStyle: UIStatusBarStyle { currentBarStyle }
  public override var childForStatusBarStyle: UIViewController? { nil }

  public override func viewDidLoad() {
    super.viewDidLoad()
    configureStackSurface()
    configureTabBar()
    configureLaunchSplash()
    observeKeyboard()
    observeCore()
    registerForTraitChanges([UITraitUserInterfaceStyle.self, UITraitHorizontalSizeClass.self]) {
      (self: Self, _: UITraitCollection) in
      self.core.setSystemDark(self.traitCollection.userInterfaceStyle == .dark)
      self.refreshLayout()
    }
    syncAll()
  }

  public override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    refreshLayout()
    layoutSurfaces()
  }

  public override func viewSafeAreaInsetsDidChange() {
    super.viewSafeAreaInsetsDidChange()
    layoutSurfaces()
    syncAll()
  }

  public func refreshAfterForeground() {
    core.setSystemDark(traitCollection.userInterfaceStyle == .dark)
    setNeedsStatusBarAppearanceUpdate()
    syncAll()
  }

  public func refreshLayout() {
    let bounds = view.bounds
    let isPad = traitCollection.userInterfaceIdiom == .pad
    let besideList = !core.config.isFamily && isPad
    let isLargeLandscape = !isPad && bounds.width > bounds.height && bounds.width >= 780
    let clientsCol = !core.config.isFamily && !besideList && isLargeLandscape
    core.setLayout(CoreLayout(besideList: besideList, clientsColumn: clientsCol))
  }

  // MARK: - Setup

  private func configureStackSurface() {
    stackSurface.onAction = { [weak self] event in self?.core.receive(event: event) }
    stackSurface.show(core.config.isFamily ? "family-stack" : "stack")
    view.addSubview(stackSurface)
  }

  private func configureTabBar() {
    guard !core.config.isFamily, traitCollection.userInterfaceIdiom != .pad else { return }
    let appearance = UITabBarAppearance()
    appearance.configureWithTransparentBackground()
    tabBar.standardAppearance = appearance
    tabBar.scrollEdgeAppearance = appearance
    tabBar.isTranslucent = true
    tabBar.delegate = self
    view.addSubview(tabBar)
  }

  private func configureLaunchSplash() {
    let cover = UIView()
    cover.backgroundColor = NessieThemeBridge.uiColor(core.chrome.state.background, fallback: .systemBackground)
    let mark = UIImageView(image: UIImage(named: "SplashMark"))
    mark.contentMode = .scaleAspectFit
    mark.translatesAutoresizingMaskIntoConstraints = false
    cover.addSubview(mark)
    NSLayoutConstraint.activate([
      mark.centerXAnchor.constraint(equalTo: cover.centerXAnchor),
      mark.centerYAnchor.constraint(equalTo: cover.centerYAnchor),
      mark.widthAnchor.constraint(equalToConstant: 72),
      mark.heightAnchor.constraint(equalToConstant: 72),
    ])
    view.addSubview(cover)
    splashView = cover
  }

  private func observeKeyboard() {
    let center = NotificationCenter.default
    center.addObserver(forName: UIResponder.keyboardWillChangeFrameNotification, object: nil, queue: .main) {
      [weak self] note in
      MainActor.assumeIsolated { self?.handleKeyboard(note) }
    }
    center.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self, self.keyboardOverlap != 0 else { return }
        self.keyboardOverlap = 0
        self.syncAll()
      }
    }
  }

  private func handleKeyboard(_ note: Notification) {
    guard let endFrame = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
    let converted = view.convert(endFrame, from: nil)
    let overlap = max(0, view.bounds.maxY - converted.minY)
    guard abs(overlap - keyboardOverlap) > 1 else { return }
    keyboardOverlap = overlap
    syncAll()
  }

  private func observeCore() {
    core.objectWillChange.sink { [weak self] _ in self?.scheduleSync() }.store(in: &cancellables)
    core.store.objectWillChange.sink { [weak self] _ in self?.scheduleSync() }.store(in: &cancellables)
    core.chrome.objectWillChange.sink { [weak self] _ in self?.scheduleSync() }.store(in: &cancellables)
    core.entrance.objectWillChange.sink { [weak self] _ in self?.scheduleSync() }.store(in: &cancellables)
    core.accessAnnouncements.objectWillChange.sink { [weak self] _ in self?.scheduleSync() }.store(in: &cancellables)
    core.dictation.objectWillChange.sink { [weak self] _ in self?.scheduleSync() }.store(in: &cancellables)
  }

  func scheduleSync() {
    guard !syncPending else { return }
    syncPending = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.syncPending = false
      self.syncAll()
    }
  }

  // MARK: - Sync & Layout

  func syncAll() {
    let pres = core.chrome.state
    view.backgroundColor = NessieThemeBridge.uiColor(pres.background, fallback: .systemBackground)

    let signedIn = core.isSignedIn
    let starting = !core.hasBooted && core.store.state == .restoring
    let showingGate = !starting && !signedIn
    let showingHold = signedIn && core.nav.hold != nil
    let inFront = showingGate || showingHold

    let stackShowing = core.stackTop.bar && !inFront
    let cachedHome = core.hasCachedHome && starting && !inFront
    dismissSplashIfReady(pending: starting && !stackShowing && !cachedHome)

    let isPad = traitCollection.userInterfaceIdiom == .pad
    let duoLayout = NessieDuoDisplay.duoLayout()
    let tabsOnSide = duoLayout != nil && !core.config.isFamily
    let topPath = signedIn ? core.nav.state.top?.address : nil
    let fullScreen = topPath.map { ScreenBarRoutes.isFullScreenTaskRoute($0, tablet: isPad) } ?? false
    let onHome = (core.stackTop.kind == "home" && stackShowing) || cachedHome
    let showTabs = onHome || (!inFront && topPath != nil && !fullScreen)
    let showIphoneTabBar = showTabs && !core.config.isFamily && !isPad && !tabsOnSide && keyboardOverlap == 0

    let covered = core.moreOpen || core.teamPickerOpen || core.entrance.view != nil
    let showCreation = !core.config.isFamily && !isPad && core.selectedTabKey == "channels"
      && showTabs && !covered && !inFront && core.nav.state.sheet == nil
      && core.stackTop.kind == "home" && core.creationOwner != nil
    if !showCreation { creationExpanded = false }

    let clearance = computeBottomClearance(
      showIphoneTabBar: showIphoneTabBar, fullScreen: fullScreen, isPad: isPad, tabsOnSide: tabsOnSide
    )
    let locale = core.copy.currentLocale
    let basePalette = core.chrome.chatPalette(bottomClearance: clearance, locale: locale)
    var stackPalette = basePalette
    stackPalette["creationClearance"] = showCreation ? "76" : "0"
    if core.config.isFamily { stackPalette["floor"] = String(Int(view.safeAreaInsets.bottom)) }
    stackSurface.updatePalette(stackPalette)
    let zeroPalette = core.chrome.chatPalette(bottomClearance: 0, locale: locale)
    NessieChatHost.updateMorePalette(zeroPalette)

    syncTabBar(visible: showIphoneTabBar, presentation: pres)
    syncFamilyChrome(visible: showTabs && core.config.isFamily && !inFront, palette: basePalette)
    syncTeamPicker(palette: zeroPalette)
    syncSheet(inFront: inFront, palette: zeroPalette)
    syncHold(showing: showingHold, palette: zeroPalette)
    syncModalOverlay(showSignedOut: showingGate)
    syncCreationOverlay(visible: showCreation, bottomClearance: clearance)
    syncDuoRail(visible: showTabs && tabsOnSide, duoLayout: duoLayout)
    let canAnnounce = signedIn && !inFront && core.nav.state.stack().count == 1
      && core.nav.state.sheet == nil && !covered && keyboardOverlap == 0
    syncBannerToast(canAnnounce: canAnnounce, bottomClearance: clearance, extraAbove: showCreation ? 76 : 0)
    syncDictationSheet()
    syncStatusBar(overHeader: stackShowing || cachedHome, presentation: pres)
    layoutSurfaces()
  }

  private func computeBottomClearance(
    showIphoneTabBar: Bool, fullScreen: Bool, isPad: Bool, tabsOnSide: Bool
  ) -> Double {
    if core.config.isFamily {
      let wide = traitCollection.userInterfaceIdiom == .pad && view.bounds.width >= 900
      return wide ? 0 : Double(56 + view.safeAreaInsets.bottom)
    }
    if keyboardOverlap > 0 || isPad || tabsOnSide || fullScreen || !showIphoneTabBar { return 0 }
    return Double(Self.tabBarHeight + view.safeAreaInsets.bottom)
  }
}

extension NessieRootViewController {
  func layoutSurfaces() {
    let bounds = view.bounds
    let duo = NessieDuoDisplay.duoLayout()
    let leftInset: CGFloat
    let rightInset: CGFloat
    if let duo, !core.config.isFamily {
      leftInset = max(CGFloat(duo["left"] ?? 0), view.safeAreaInsets.left, 12)
      rightInset = max(CGFloat(duo["right"] ?? 0), view.safeAreaInsets.right, 84)
    } else if core.config.isFamily && traitCollection.userInterfaceIdiom == .pad && bounds.width >= 900 {
      leftInset = core.chrome.state.family?.view == "young" ? 112 : 96
      rightInset = 0
    } else {
      leftInset = 0
      rightInset = 0
    }
    let contentFrame = CGRect(
      x: leftInset, y: 0, width: max(0, bounds.width - leftInset - rightInset), height: bounds.height
    )
    stackSurface.frame = contentFrame
    holdSurfaceView?.frame = contentFrame
    familyChromeView?.frame = bounds
    teamPickerView?.frame = bounds
    modalHost?.view.frame = bounds
    splashView?.frame = bounds
    layoutChromeOverlays(bounds: bounds, duo: duo)
  }

  private func layoutChromeOverlays(bounds: CGRect, duo: [String: Double]?) {
    if tabBar.superview != nil {
      let barHeight = Self.tabBarHeight + view.safeAreaInsets.bottom
      tabBar.frame = CGRect(x: 0, y: bounds.height - barHeight, width: bounds.width, height: barHeight)
    }
    if let creation = creationHost {
      if creationExpanded {
        creation.view.frame = bounds
      } else {
        let bottom = view.safeAreaInsets.bottom + Self.tabBarHeight + 16
        let size = Self.creationButtonSize
        let originX = bounds.width - size - 16
        let originY = bounds.height - bottom - size
        creation.view.frame = CGRect(x: originX, y: originY, width: size, height: size)
      }
    }
    if let duoHost = duoRailHost, let duo {
      let top = max(view.safeAreaInsets.top, CGFloat(duo["railTop"] ?? 0)) + 12
      let bottom = max(view.safeAreaInsets.bottom, keyboardOverlap) + 12
      let height = max(120, bounds.height - top - bottom)
      duoHost.view.frame = CGRect(x: bounds.width - 72, y: top, width: 60, height: height)
    }
    if let btHost = bannerToastHost {
      let height: CGFloat = 140
      let bottom = view.safeAreaInsets.bottom + (tabBar.isHidden ? 0 : Self.tabBarHeight)
      let originY = max(0, bounds.height - bottom - height)
      btHost.view.frame = CGRect(x: 0, y: originY, width: bounds.width, height: height)
    }
  }
}
