import Combine
import SwiftUI
import UIKit

/// The room every native screen leaves for the tab bar that floats over the stack.
private struct StackBottomClearance: View {
  @EnvironmentObject private var palette: ChatPalette
  var body: some View { Color.clear.frame(height: palette.clearance) }
}

/// The Channels tab's root. It owns the home's data for as long as the home is in the stack,
/// whatever is pushed over it.
final class HomeScreenController: UIHostingController<AnyView> {
  let api: ChatAPI
  let store: ChannelsHomeStore
  let homeNavigation = ChannelsHomeNavigation()
  private var starting: Task<Void, Never>?

  init(api: ChatAPI, palette: ChatPalette, action: @escaping (String, String) -> Void) {
    self.api = api
    store = ChannelsHomeStore(api: api)
    super.init(rootView: AnyView(EmptyView()))
    rootView = AnyView(LocalizedChatRoot(
      palette: palette,
      content: ChannelsHomeView(api: api, store: store, navigation: homeNavigation, action: action)))
    navigationItem.backButtonDisplayMode = .minimal
    api.authorizationFailed = { action("renew", "") }
    starting = Task { [store] in await store.start() }
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) { fatalError("init(coder:) is not supported") }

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

  init(
    routeKey: String, address: String, palette: ChatPalette,
    command: @escaping (_ owner: String, _ revision: Int, _ id: String, _ value: String) -> Void
  ) {
    self.routeKey = routeKey
    self.address = address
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
  let path: String
  /// The page's history entry for this conversation; nil when the Channels home opened it.
  var ledgerKey: String?
  let bar: ChatPageBar
  private let palette: ChatPalette
  private let action: (ChatScreenController, String, String) -> Void
  private var observation: AnyCancellable?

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
    super.init(rootView: AnyView(EmptyView()))
    navigationItem.backButtonDisplayMode = .minimal
    render()
    apply(state)
    observation = bar.$state.dropFirst().sink { [weak self] next in self?.apply(next) }
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) { fatalError("init(coder:) is not supported") }

  /// A returning conversation takes its renewed grant without losing its scroll or its draft.
  func bind(_ next: ChatAPI, ledgerKey: String?) {
    self.ledgerKey = ledgerKey
    guard next !== api else { return }
    api = next
    render()
  }

  private func render() {
    let send: ChatAction = { [weak self] id, value in
      guard let self else { return }
      self.action(self, id, value)
    }
    let page = NativeChatPage(api: api, path: path, action: send, bar: bar)
      .environment(\.channelSectionAction, { send("channel-section", $0) })
      .environment(\.openMessagePresenter, { send("present-message", $0) })
      .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
    rootView = AnyView(LocalizedChatRoot(palette: palette, content: page))
    api.authorizationFailed = { send("renew", "") }
  }

  private func apply(_ state: ChatPageBarState) {
    navigationItem.title = state.title
    var children: [UIMenuElement] = []
    if let search = state.searchPath {
      children.append(UIAction(title: L("Search messages")) { [bar] _ in bar.open(search) })
    }
    if let info = state.infoPath {
      children.append(UIAction(title: L("Channel information")) { [bar] _ in bar.open(info) })
    }
    children.append(UIAction(title: L("Open in web")) { [bar] _ in bar.openInWeb() })
    let more = UIBarButtonItem(
      title: nil, image: UIImage(systemName: "ellipsis"), primaryAction: nil, menu: UIMenu(children: children))
    more.accessibilityLabel = L("More actions")
    var items = [more]
    if let on = state.starred {
      let star = UIBarButtonItem(
        title: nil, image: UIImage(systemName: on ? "star.fill" : "star"),
        primaryAction: UIAction { [bar] _ in bar.toggleStar() }, menu: nil)
      star.accessibilityLabel = L(on ? "Remove from Starred" : "Add to Starred")
      star.accessibilityIdentifier = "nessie.native.chat.star"
      items.append(star)
    }
    // UIKit lists the trailing-most control first.
    navigationItem.rightBarButtonItems = items
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    NativeChatStatusInk.refresh?()
  }
}
