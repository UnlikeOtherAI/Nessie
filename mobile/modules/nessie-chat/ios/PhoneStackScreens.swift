import Combine
import SwiftUI
import UIKit

/// The room every native screen leaves for the tab bar that floats over the stack.
private struct StackBottomClearance: View {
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
  let api: ChatAPI
  let store: ChannelsHomeStore
  let homeNavigation = ChannelsHomeNavigation()
  private let palette: ChatPalette
  private var starting: Task<Void, Never>?

  init(api: ChatAPI, palette: ChatPalette, inSplitColumn: Bool = false, action: @escaping (String, String) -> Void) {
    self.api = api
    self.palette = palette
    store = ChannelsHomeStore(api: api)
    super.init(rootView: AnyView(EmptyView()))
    rootView = AnyView(LocalizedChatRoot(
      palette: palette,
      content: ChannelsHomeView(
        api: api, store: store, navigation: homeNavigation, inSplitColumn: inSplitColumn, action: action)))
    navigationItem.backButtonDisplayMode = .minimal
    api.authorizationFailed = { action("renew", "") }
    starting = Task { [store] in await store.start() }
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) { fatalError("init(coder:) is not supported") }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(palette.list)
  }

  func updateSurface(_ color: UIColor) {
    viewIfLoaded?.backgroundColor = color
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
  }

  func updateSurface(_ color: UIColor) {
    viewIfLoaded?.backgroundColor = color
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
      palette.list.ignoresSafeArea()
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
  /// The bar of a native Clients screen (`Clients/ClientsPage.swift`), which publishes its own controls.
  let clientsBar: ClientsBar
  private let palette: ChatPalette
  private let action: (ChatScreenController, String, String) -> Void
  private var observation: AnyCancellable?
  private var clientsObservation: AnyCancellable?
  private var isClients: Bool { ClientsRoute(path: path) != nil }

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
    clientsBar = ClientsBar(ClientsBarState(title: clientsRoute?.defaultTitle ?? titleHint ?? ""))
    super.init(rootView: AnyView(EmptyView()))
    navigationItem.backButtonDisplayMode = .minimal
    render()
    if clientsRoute != nil { applyClients(clientsBar.state) } else { apply(state) }
    observation = bar.$state.dropFirst().sink { [weak self] next in
      guard let self, !self.isClients else { return }
      self.apply(next)
    }
    clientsObservation = clientsBar.$state.dropFirst().sink { [weak self] next in
      guard let self, self.isClients else { return }
      self.applyClients(next)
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
    render()
  }

  /// Update query params on a home-owned native screen in place (for ?message=, ?research=, ?tab=).
  func navigateInPlace(_ nextPath: String) {
    guard homeOwned, nextPath != path else { return }
    api.updatePath(nextPath)
    path = nextPath
    render()
  }

  private func render() {
    let send: ChatAction = { [weak self] id, value in
      guard let self else { return }
      self.action(self, id, value)
    }
    if isClients {
      // A Clients address is drawn by its section; it reads no conversation directory.
      let page = ClientsPage(api: api, path: path, action: send, bar: clientsBar)
        .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
      rootView = AnyView(LocalizedChatRoot(palette: palette, content: page))
      api.authorizationFailed = { send("renew", "") }
      applyClients(clientsBar.state)
      return
    }
    let page = NativeChatPage(api: api, path: path, action: send, bar: bar)
      .environment(\.channelSectionAction, { send("channel-section", $0) })
      .environment(\.openMessagePresenter, { send("present-message", $0) })
      .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
    rootView = AnyView(LocalizedChatRoot(palette: palette, content: page))
    api.authorizationFailed = { send("renew", "") }
  }

  /// A Clients screen's title and controls, as the screen published them.
  private func applyClients(_ state: ClientsBarState) {
    navigationItem.title = state.title
    navigationItem.rightBarButtonItems = clientsBar.items()
  }

  /// The bar from the page's items: what fits is drawn, the rest folds into More, as the web header does.
  private func apply(_ state: ChatPageBarState) {
    navigationItem.title = state.title
    let layout = ConversationBarLayout(state.items, width: ConversationBarLayout.screenWidth)
    navigationItem.rightBarButtonItems = ConversationBarButtons.items(layout) { [bar] command in
      bar.perform(command)
    }
  }

  private let topBackdrop = UIView()

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(palette.surface)
    topBackdrop.backgroundColor = UIColor(palette.rail)
    topBackdrop.isUserInteractionEnabled = false
    topBackdrop.translatesAutoresizingMaskIntoConstraints = false
    view.insertSubview(topBackdrop, at: 0)
    NSLayoutConstraint.activate([
      topBackdrop.topAnchor.constraint(equalTo: view.topAnchor),
      topBackdrop.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      topBackdrop.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      topBackdrop.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
    ])
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    if topBackdrop.superview === view { view.sendSubviewToBack(topBackdrop) }
  }

  func updateSurface(_ color: UIColor, rail: UIColor) {
    viewIfLoaded?.backgroundColor = color
    topBackdrop.backgroundColor = rail
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    NativeChatStatusInk.refresh?()
  }
}

/// Placeholder shown on the iPad Channels detail floor before a conversation opens or when empty.
final class ChannelsEmptyFloorController: UIHostingController<AnyView> {
  private let palette: ChatPalette
  private let topBackdrop = UIView()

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
    topBackdrop.backgroundColor = UIColor(palette.rail)
    topBackdrop.isUserInteractionEnabled = false
    topBackdrop.translatesAutoresizingMaskIntoConstraints = false
    view.insertSubview(topBackdrop, at: 0)
    NSLayoutConstraint.activate([
      topBackdrop.topAnchor.constraint(equalTo: view.topAnchor),
      topBackdrop.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      topBackdrop.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      topBackdrop.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
    ])
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    if topBackdrop.superview === view { view.sendSubviewToBack(topBackdrop) }
  }

  func updateSurface(_ color: UIColor, rail: UIColor) {
    viewIfLoaded?.backgroundColor = color
    topBackdrop.backgroundColor = rail
  }
}
