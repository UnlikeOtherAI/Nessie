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
    starting = Task { [weak store] in await store?.start() }
  }

  init(
    cached: CachedChannelsHome, palette: ChatPalette, inSplitColumn: Bool = false
  ) {
    self.api = nil
    self.palette = palette
    // Nobody is signed in yet, so nothing answers what the list asks for.
    self.actionHandler = { _, _ in }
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
    starting = Task { [weak store] in await store?.start() }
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
    starting = nil
    store.stop()
    rootView = AnyView(EmptyView())
  }
}

/// A section's list. The app core works out its rows and its bar.
final class MenuScreenController: UIHostingController<AnyView> {
  private struct DrawnBar: Equatable {
    let bar: StackBar
    /// The Help or Assistant button.
    let doorway: AssistantDoorway?
  }

  let state = MenuColumnState()
  var bar: StackBar?
  private var drawnBar: DrawnBar?
  private(set) var menuID: String?
  private(set) var menuOwner: String?
  let address: String
  /// The row the person pressed last: the name of the screen it opens, before that screen says so.
  private(set) var pressedTitle: String?
  private let palette: ChatPalette
  private let topBackdrop = StackTopBackdrop()

  init(
    address: String, palette: ChatPalette,
    command: @escaping (_ owner: String, _ revision: Int, _ id: String, _ value: String) -> Void
  ) {
    self.address = address
    self.palette = palette
    super.init(rootView: AnyView(EmptyView()))
    let list = MenuColumnView(state: state) { [weak self] revision, id, value in
      guard let self, let owner = self.menuOwner else { return }
      self.pressedTitle = self.state.snapshot?.model.entries.first { $0.id == id }?.title
      command(owner, revision, id, value)
    }
    rootView = AnyView(LocalizedChatRoot(palette: palette, content: StackMenuSurface(list: list)))
    navigationItem.backButtonDisplayMode = .minimal
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) { fatalError("init(coder:) is not supported") }

  func update(_ menu: PhoneStackHost.Menu) {
    menuOwner = menu.owner
    menuID = menu.model.id
    state.snapshot = MenuColumnSnapshot(revision: menu.revision, model: menu.model, owner: menu.owner)
  }

  /// The section's own address, without what it was asked to show.
  var section: String { String(address.prefix { $0 != "?" && $0 != "#" }) }

  /// Draws the bar again only when something in it changed. `press` names the control.
  func drawBar(attention: ((String) -> Void)?, press: @escaping (_ id: String) -> Void) {
    guard let bar else { return }
    let next = DrawnBar(bar: bar, doorway: AssistantStore.shared.state.doorway(section))
    guard next != drawnBar else { return }
    drawnBar = next
    let extras = [next.doorway?.barItem(section)].compactMap { $0 }
    StackBarBuilder.apply(bar, to: self, attention: attention, extras: extras, palette: palette, press: press)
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

  func dispose() {
    state.snapshot = nil
    bar = nil
    drawnBar = nil
    rootView = AnyView(EmptyView())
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

/// A conversation, or any other page with an address. A conversation's bar is set from what is already
/// known before the screen is pushed, and follows the page afterwards.
final class ChatScreenController: UIHostingController<AnyView> {
  private(set) var api: ChatAPI
  private(set) var path: String
  /// The core's name for this visit; nil until the core answers the tap on the Channels home that opened it.
  var ledgerKey: String?
  let bar: ChatPageBar
  private var conversation: ConversationController?
  private var appeared = false
  private var uncovered = false
  private let palette: ChatPalette
  private let action: (ChatScreenController, String, String) -> Void
  private var observation: AnyCancellable?
  private var doorways: AnyCancellable?
  private var isClients: Bool { ClientsRoute(path: path) != nil }
  private var isDev: Bool { DevRoute(path: path) != nil }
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
    let clientsRoute = ClientsRoute(path: path)
    super.init(rootView: AnyView(EmptyView()))
    if drawsConversation { conversation = ConversationController(api: api) }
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
    }
    observation = bar.$state.dropFirst().sink { [weak self] next in
      if let self, self.drawsConversation { self.apply(next) }
    }
    guard drawsConversation else { return }
    doorways = AssistantStore.shared.$state.dropFirst().receive(on: DispatchQueue.main).sink { [weak self] _ in
      guard let self, self.doorway != self.shownDoorway else { return }
      self.apply(self.bar.state)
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
    if drawsConversation {
      if let conversation {
        conversation.bind(next, path: path)
      } else {
        conversation = ConversationController(api: next)
      }
    } else if let conversation {
      conversation.dispose()
      self.conversation = nil
    }
    render()
  }

  /// Update query params on a home-owned native screen in place (for ?message=, ?research=, ?tab=).
  func navigateInPlace(_ nextPath: String) {
    guard homeOwned, nextPath != path else { return }
    api.updatePath(nextPath)
    path = nextPath
    conversation?.bind(api, path: path)
    render()
  }

  private func render() {
    let send: ChatAction = { [weak self] id, value in
      guard let self else { return }
      self.action(self, id, value)
    }
    if let route = AdminRoute(path: api.intent ?? path) {
      let page = section(AdminPage(api: api, route: route, action: send).id(api.owner))
      show(page)
      api.authorizationFailed = { send("renew", "") }
      return
    }
    if isClients {
      // A Clients address is drawn by its section; it reads no conversation directory.
      let page = section(ClientsPage(api: api, path: path, action: send))
      show(page)
      api.authorizationFailed = { send("renew", "") }
      return
    }
    if let route = FinanceRoute(path) {
      let page = section(FinancePage(api: api, route: route, action: send))
      rootView = AnyView(LocalizedChatRoot(
        palette: palette, content: page.modifier(InstalledReleasePrompt(user: api.userID))))
      api.authorizationFailed = { send("renew", "") }
      return
    }
    if isDev {
      // A Dev address is drawn by its screen; it reads no conversation directory either.
      let page = section(DevPage(api: api, path: path, action: send))
      show(page)
      api.authorizationFailed = { send("renew", "") }
      return
    }
    if isProjects {
      let page = section(ProjectsPage(api: api, path: path, action: send))
      show(page)
      api.authorizationFailed = { send("renew", "") }
      return
    }
    if isFamily {
      // A family address is drawn by its screen; it reads no conversation directory.
      let page = FamilyPage(api: api, path: path, isRoot: isFamilyRoot, action: send)
        // The family's tab bar stands under a section's first screen only.
        .safeAreaInset(edge: .bottom, spacing: 0) { if isFamilyRoot { StackBottomClearance() } }
      show(page)
      api.authorizationFailed = { send("renew", "") }
      return
    }
    let controller = conversation ?? ConversationController(api: api)
    conversation = controller
    let page = NativeChatPage(
      api: api, path: path, action: send, bar: bar, homeOwned: homeOwned, controller: controller)
      .environment(\.openMessagePresenter, { send("present-message", $0) })
      .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
    show(page)
    apply(bar.state)
    api.authorizationFailed = { send("renew", "") }
  }

  /// A page that brings its own toolbar gets the Help or Assistant button beside it.
  private func section(_ page: some View) -> some View {
    page.modifier(ShellTabToolbar(path: path, open: { [weak self] target in
      guard let self else { return }
      self.action(self, "navigate", target)
    }, press: { [weak self] id in
      guard let self else { return }
      self.action(self, id, "")
    }))
      .modifier(AssistantToolbar(owner: api.owner))
      .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
  }

  /// The stack colours one bar for every screen, so a page brings only its title and buttons.
  private func show(_ page: some View) {
    rootView = AnyView(
      LocalizedChatRoot(palette: palette, content: page
        .environment(\.nessieHostDressesBar, true)
        .modifier(InstalledReleasePrompt(user: api.userID))))
  }

  private var doorway: AssistantDoorway? { AssistantStore.shared.state.doorway(api.owner) }
  private var shownDoorway: AssistantDoorway?
  /// Its bar comes from the conversation; every other page brings its own toolbar.
  private var drawsConversation: Bool {
    !api.isAdminPage && !isClients && !isDev && !isProjects && !isFamily && FinanceRoute(path) == nil
  }

  /// The bar from the page's items: what fits is drawn, the rest folds into More, as the web header does.
  private func apply(_ state: ChatPageBarState) {
    navigationItem.title = state.title
    shownDoorway = doorway
    let room = ConversationBarLayout.screenWidth - (shownDoorway == nil ? 0 : 44)
    let layout = ConversationBarLayout(state.items, width: room)
    navigationItem.rightBarButtonItems = ConversationBarButtons.items(layout) { [bar] command in
      bar.perform(command)
    } + [shownDoorway?.barItem(api.owner)].compactMap { $0 }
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
    conversation?.visible = !api.isAdminPage && appeared && uncovered
  }

  func dispose() {
    conversation?.dispose()
    conversation = nil
    api.authorizationFailed = nil
    bar.perform = { _ in }
    observation?.cancel()
    observation = nil
    doorways?.cancel()
    doorways = nil
    rootView = AnyView(EmptyView())
  }

  override func viewWillDisappear(_ animated: Bool) {
    appeared = false
    conversation?.visible = false
    super.viewWillDisappear(animated)
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    appeared = true
    conversation?.visible = !api.isAdminPage && uncovered
    NativeChatStatusInk.refresh?()
  }
}
