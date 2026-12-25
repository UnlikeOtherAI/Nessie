import Combine
import NessieUI
import SwiftUI
import UIKit

/// Pins a rail-coloured strip behind the status bar and navigation bar so iOS 26
/// translucent bars never expose bare system background before or after paint.
@MainActor
final class StackTopBackdrop {
  private let view = UIView()

  func attach(to parent: UIView, rail: UIColor) {
    view.backgroundColor = rail
    view.isUserInteractionEnabled = false
    view.translatesAutoresizingMaskIntoConstraints = false
    parent.insertSubview(view, at: 0)
    NSLayoutConstraint.activate([
      view.topAnchor.constraint(equalTo: parent.topAnchor),
      view.leadingAnchor.constraint(equalTo: parent.leadingAnchor),
      view.trailingAnchor.constraint(equalTo: parent.trailingAnchor),
      view.bottomAnchor.constraint(equalTo: parent.safeAreaLayoutGuide.topAnchor),
    ])
  }

  func sendToBack(in parent: UIView) {
    if view.superview === parent { parent.sendSubviewToBack(view) }
  }

  func update(_ rail: UIColor) {
    if view.backgroundColor != rail { view.backgroundColor = rail }
  }
}

/// The room every native screen leaves for the tab bar that floats over the stack.
struct StackBottomClearance: View {
  @EnvironmentObject private var palette: ChatPalette
  @State private var keyboardVisible = false
  private var clearance: CGFloat {
    guard !keyboardVisible, palette.clearance > 0 else { return 0 }
    let windowBottom = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows).first(where: \.isKeyWindow)?.safeAreaInsets.bottom ?? 0
    return max(0, palette.clearance - windowBottom)
  }
  var body: some View {
    Color.clear.frame(height: clearance)
      .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in
        keyboardVisible = true
      }
      .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
        keyboardVisible = false
      }
  }
}

/// The Channels tab's root. It owns the home's data for as long as the home is in the stack,
/// whatever is pushed over it.
final class HomeScreenController: UIHostingController<AnyView> {
  private(set) var api: ChatAPI?
  let store: ChannelsHomeStore
  let homeNavigation = ChannelsHomeNavigation()
  private let palette: ChatPalette
  private let topBackdrop = StackTopBackdrop()
  private var actionHandler: (String, String) -> Void
  private var starting: Task<Void, Never>?

  var isCachedOnly: Bool { api == nil }

  init(api: ChatAPI, palette: ChatPalette, inSplitColumn: Bool = false, action: @escaping (String, String) -> Void) {
    self.api = api
    self.palette = palette
    self.actionHandler = action
    store = ChannelsHomeStore(api: api)
    super.init(rootView: AnyView(EmptyView()))
    rootView = AnyView(LocalizedChatRoot(
      palette: palette,
      content: ChannelsHomeView(
        store: store, navigation: homeNavigation, inSplitColumn: inSplitColumn
      ) { [weak self] id, value in self?.actionHandler(id, value) }))
    navigationItem.backButtonDisplayMode = .minimal
    api.authorizationFailed = { [weak self] in self?.actionHandler("renew", "") }
    starting = Task { [store] in await store.start() }
  }

  init(
    cached: CachedChannelsHome, palette: ChatPalette, inSplitColumn: Bool = false,
    action: @escaping (String, String) -> Void
  ) {
    self.api = nil
    self.palette = palette
    self.actionHandler = action
    store = ChannelsHomeStore(cached: cached)
    super.init(rootView: AnyView(EmptyView()))
    rootView = AnyView(LocalizedChatRoot(
      palette: palette,
      content: ChannelsHomeView(
        store: store, navigation: homeNavigation, inSplitColumn: inSplitColumn
      ) { [weak self] id, value in self?.actionHandler(id, value) }))
    navigationItem.backButtonDisplayMode = .minimal
  }

  func matchesCachedScope(of liveAPI: ChatAPI) -> Bool {
    guard isCachedOnly else { return false }
    let cached = store.cachedScope
    return cached.endpoint == liveAPI.endpoint.absoluteString
      && cached.userID == liveAPI.userID
      && cached.organizationID == liveAPI.organizationID
      && cached.teamID == liveAPI.teamID
  }

  func attach(api liveAPI: ChatAPI, action: @escaping (String, String) -> Void) {
    self.api = liveAPI
    self.actionHandler = action
    liveAPI.authorizationFailed = { [weak self] in self?.actionHandler("renew", "") }
    store.attach(api: liveAPI)
    starting?.cancel()
    starting = Task { [store] in await store.start() }
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) { fatalError("init(coder:) is not supported") }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(palette.list)
    topBackdrop.attach(to: view, rail: UIColor(palette.rail))
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    topBackdrop.sendToBack(in: view)
  }

  func updateSurface(_ color: UIColor, rail: UIColor) {
    viewIfLoaded?.backgroundColor = color
    topBackdrop.update(rail)
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    NativeChatStatusInk.refresh?()
  }

  /// Nothing from this sign-in or team stays on screen once the home leaves the stack.
  func dispose() {
    starting?.cancel()
    store.stop()
  }
}

/// A section's list, published by the page and drawn natively. Its bar is the page's own
/// descriptor for that list.
final class MenuScreenController: UIHostingController<AnyView> {
  let state = MenuColumnState()
  var layerKey: String?
  var bar: StackBar?
  var barIsRoot = false
  private(set) var menuID: String?
  var menuOwner: String?
  var routeKey: String
  var address: String
  /// The row the person pressed last: the name of the screen it opens, before that screen says so.
  private(set) var pressedTitle: String?
  private let palette: ChatPalette
  private let topBackdrop = StackTopBackdrop()

  init(
    routeKey: String, address: String, palette: ChatPalette,
    command: @escaping (_ owner: String, _ revision: Int, _ id: String, _ value: String) -> Void
  ) {
    self.routeKey = routeKey
    self.address = address
    self.palette = palette
    super.init(rootView: AnyView(EmptyView()))
    let list = MenuColumnView(state: state) { [weak self] revision, id, value in
      guard let self, let owner = self.menuOwner else { return }
      if id != "presented" {
        self.pressedTitle = self.state.snapshot?.model.entries.first { $0.id == id }?.title
      }
      command(owner, revision, id, value)
    }
    rootView = AnyView(LocalizedChatRoot(palette: palette, content: StackMenuSurface(list: list)))
    navigationItem.backButtonDisplayMode = .minimal
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) { fatalError("init(coder:) is not supported") }

  func update(owner: String, routeKey: String, revision: Int, model: MenuColumn) {
    menuOwner = owner
    self.routeKey = routeKey
    menuID = model.id
    state.snapshot = MenuColumnSnapshot(revision: revision, model: model, owner: owner)
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(palette.list)
    topBackdrop.attach(to: view, rail: UIColor(palette.rail))
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    topBackdrop.sendToBack(in: view)
  }

  func updateSurface(_ color: UIColor, rail: UIColor) {
    viewIfLoaded?.backgroundColor = color
    topBackdrop.update(rail)
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    NativeChatStatusInk.refresh?()
  }
}

private struct StackMenuSurface: View {
  @EnvironmentObject private var palette: ChatPalette
  let list: MenuColumnView

  var body: some View {
    ZStack {
      palette.list.ignoresSafeArea(edges: .bottom)
      list
    }
    .accessibilityIdentifier("nessie.interface.navigation")
  }
}

/// A conversation. Its bar is set from what is already known before the screen is pushed,
/// and follows the page afterwards.
final class ChatScreenController: UIHostingController<AnyView> {
  private(set) var api: ChatAPI
  private(set) var path: String
  /// The page's history entry for this conversation; nil when the Channels home opened it.
  var ledgerKey: String?
  let bar: ChatPageBar
  private let conversation: ConversationController
  private var appeared = false
  private var uncovered = false
  private let palette: ChatPalette
  private let action: (ChatScreenController, String, String) -> Void
  private var observation: AnyCancellable?
  private var isClients: Bool { ClientsRoute(path: path) != nil }
  private var isDev: Bool { DevRoute(path: path) != nil }
  private var adminTitle: AnyCancellable?
  private var isProjects: Bool { ProjectsRoute(path: path) != nil }
  private var isFamily: Bool { FamilyRoute(path: path) != nil }
  /// The first screen of a family section, which draws its own title.
  var isFamilyRoot = false { didSet { if isFamilyRoot != oldValue { render() } } }

  var homeOwned: Bool { ledgerKey == nil }

  init(
    api: ChatAPI, path: String, ledgerKey: String?, titleHint: String?, palette: ChatPalette,
    action: @escaping (ChatScreenController, String, String) -> Void
  ) {
    self.api = api
    self.path = path
    self.ledgerKey = ledgerKey
    self.palette = palette
    self.action = action
    let known = api.preparedDirectory ?? ChatSeeds.shared.directory(api.generation)
    let identity = ChatPageIdentity(path: path, directory: known)
    var state = identity.bar(me: known?.me ?? .null, favorites: ChatSeeds.shared.favorites(api.generation))
    // A room nothing has read yet still opens under the name of the row that led to it.
    if identity.channel == nil, identity.parts.first == "channels", let titleHint, !titleHint.isEmpty {
      state.title = titleHint
    }
    bar = ChatPageBar(state)
    conversation = ConversationController(api: api)
    let clientsRoute = ClientsRoute(path: path)
    super.init(rootView: AnyView(EmptyView()))
    navigationItem.backButtonDisplayMode = .minimal
    render()
    if api.isAdminPage { return }
    if let clientsRoute {
      navigationItem.title = clientsRoute.defaultTitle
    } else if let route = FinanceRoute(path) {
      navigationItem.title = route.title
    } else if let devRoute = DevRoute(path: path) {
      navigationItem.title = devRoute.defaultTitle
    } else if let projectsRoute = ProjectsRoute(path: path) {
      navigationItem.title = projectsRoute.defaultTitle
    } else if let familyRoute = FamilyRoute(path: path) {
      navigationItem.title = familyRoute.defaultTitle
    } else {
      apply(state)
    }
    observation = bar.$state.dropFirst().sink { [weak self] next in
      guard let self, !self.isClients, !self.isDev, !self.isProjects, !self.isFamily,
            FinanceRoute(self.path) == nil else { return }
      self.apply(next)
    }
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) { fatalError("init(coder:) is not supported") }

  /// A returning conversation takes its renewed grant without losing its scroll or its draft.
  func bind(_ next: ChatAPI, ledgerKey: String?) {
    self.ledgerKey = ledgerKey
    let pathChanged = next.path != path || next.highlightMessageID != api.highlightMessageID
    guard next !== api || pathChanged else { return }
    api = next
    path = next.path
    conversation.bind(next, path: path)
    render()
  }

  /// Update query params on a home-owned native screen in place (for ?message=, ?research=, ?tab=).
  func navigateInPlace(_ nextPath: String) {
    guard homeOwned, nextPath != path else { return }
    api.updatePath(nextPath)
    path = nextPath
    conversation.bind(api, path: path)
    render()
  }

  private func render() {
    let send: ChatAction = { [weak self] id, value in
      guard let self else { return }
      self.action(self, id, value)
    }
    if api.isAdminPage {
      let page = AdminPageRoot(api: api, action: send).id(api.owner)
        .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
      rootView = AnyView(LocalizedChatRoot(
        palette: palette, content: page.modifier(InstalledReleasePrompt(user: api.userID))))
      api.authorizationFailed = { send("renew", "") }
      adminTitle = api.$adminScreen.sink { [weak self] snapshot in
        self?.navigationItem.title = snapshot?.screen.title ?? L("Loading…")
      }
      return
    }
    if isClients {
      // A Clients address is drawn by its section; it reads no conversation directory.
      let page = ClientsPage(api: api, path: path, action: send)
        .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
      show(page)
      api.authorizationFailed = { send("renew", "") }
      return
    }
    if let route = FinanceRoute(path) {
      let page = FinancePage(api: api, route: route, action: send)
        .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
      rootView = AnyView(LocalizedChatRoot(
        palette: palette, content: page.modifier(InstalledReleasePrompt(user: api.userID))))
      api.authorizationFailed = { send("renew", "") }
      return
    }
    if isDev {
      // A Dev address is drawn by its screen; it reads no conversation directory either.
      let page = DevPage(api: api, path: path, action: send)
        .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
      show(page)
      api.authorizationFailed = { send("renew", "") }
      return
    }
    if isProjects {
      let page = ProjectsPage(api: api, path: path, action: send)
        .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
      show(page)
      api.authorizationFailed = { send("renew", "") }
      return
    }
    if isFamily {
      // A family address is drawn by its screen; it reads no conversation directory.
      let page = FamilyPage(api: api, path: path, isRoot: isFamilyRoot, action: send)
        .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
      show(page)
      api.authorizationFailed = { send("renew", "") }
      return
    }
    let page = NativeChatPage(
      api: api, path: path, action: send, bar: bar, homeOwned: homeOwned, controller: conversation)
      .environment(\.channelSectionAction, { send("channel-section", $0) })
      .environment(\.openMessagePresenter, { send("present-message", $0) })
      .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
    show(page)
    api.authorizationFailed = { send("renew", "") }
  }

  /// The stack colours one bar for every screen, so a page brings only its title and buttons.
  private func show(_ page: some View) {
    rootView = AnyView(
      LocalizedChatRoot(palette: palette, content: page
        .environment(\.nessieHostDressesBar, true)
        .modifier(InstalledReleasePrompt(user: api.userID))))
  }

  /// The bar from the page's items: what fits is drawn, the rest folds into More, as the web header does.
  private func apply(_ state: ChatPageBarState) {
    navigationItem.title = state.title
    let layout = ConversationBarLayout(state.items, width: ConversationBarLayout.screenWidth)
    navigationItem.rightBarButtonItems = ConversationBarButtons.items(layout) { [bar] command in
      bar.perform(command)
    }
  }

  private let topBackdrop = StackTopBackdrop()

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(palette.surface)
    topBackdrop.attach(to: view, rail: UIColor(palette.rail))
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    topBackdrop.sendToBack(in: view)
  }

  func updateSurface(_ color: UIColor, rail: UIColor) {
    viewIfLoaded?.backgroundColor = color
    topBackdrop.update(rail)
  }

  func setUncovered(_ value: Bool) {
    uncovered = value
    conversation.visible = !api.isAdminPage && appeared && uncovered
  }

  func dispose() {
    conversation.dispose()
    bar.perform = { _ in }
    observation?.cancel()
    adminTitle?.cancel()
  }

  override func viewWillDisappear(_ animated: Bool) {
    appeared = false
    conversation.visible = false
    super.viewWillDisappear(animated)
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    appeared = true
    conversation.visible = !api.isAdminPage && uncovered
    NativeChatStatusInk.refresh?()
  }
}

/// Placeholder shown on the iPad Channels detail floor before a conversation opens or when empty.
final class ChannelsEmptyFloorController: UIHostingController<AnyView> {
  private let palette: ChatPalette
  private let topBackdrop = StackTopBackdrop()

  init(palette: ChatPalette, loading: Bool) {
    self.palette = palette
    super.init(rootView: AnyView(EmptyView()))
    navigationItem.backButtonDisplayMode = .minimal
    let view = Group {
      if loading {
        ProgressView().tint(palette.link)
      } else {
        ContentUnavailableView(L("Choose a conversation"), systemImage: "bubble.left.and.bubble.right")
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(palette.surface.ignoresSafeArea(edges: .bottom))
    .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
    rootView = AnyView(LocalizedChatRoot(palette: palette, content: view))
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) { fatalError("init(coder:) is not supported") }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(palette.surface)
    topBackdrop.attach(to: view, rail: UIColor(palette.rail))
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    topBackdrop.sendToBack(in: view)
  }

  func updateSurface(_ color: UIColor, rail: UIColor) {
    viewIfLoaded?.backgroundColor = color
    topBackdrop.update(rail)
  }
}

private struct AdminPageRoot: View {
  @ObservedObject var api: ChatAPI
  let action: ChatAction

  @ViewBuilder var body: some View {
    if api.adminScreen?.screen.sessionView != nil, api.adminScreen?.path == api.path {
      DevPage(api: api, path: api.path, action: action)
    } else {
      NativeAdminPage(api: api, action: action) { EmptyView() }
    }
  }
}
