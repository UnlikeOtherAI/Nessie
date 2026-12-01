import ExpoModulesCore
import os
import SwiftUI
import UIKit

private final class ChatSessions: ObservableObject {
  static let shared = ChatSessions()
  @Published var sessions: [String: ChatAPI] = [:]
  private var drafts: ChatDrafts?

  func admit(_ grant: [String: String], origin: String) {
    guard let owner = grant["owner"] else { return }
    if grant["surface"] == "clients" {
      guard let location = ChatAPI.ClientsLocation(grant), ClientsPageRoute(location.address) != nil else { return }
    }
    if let existing = sessions[owner] {
      existing.renew(grant, origin)
    } else if let api = ChatAPI(grant, origin, drafts: drafts) {
      if drafts !== api.drafts {
        retire("")
        drafts = api.drafts
      }
      sessions[owner] = api
    }
  }

  func retire(_ owner: String) {
    for id in Array(sessions.keys) where owner.isEmpty || id == owner {
      sessions.removeValue(forKey: id)?.retire()
    }
    if owner.isEmpty {
      drafts?.clear()
      drafts = nil
    }
  }

  func retireScope(_ generation: String) {
    if drafts?.scope.generation == generation { retire("") }
  }
}

public final class NessieChatModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NessieChat")
    AsyncFunction("prepareSharedSession") { (site: String, origin: String) async in
      guard let admin = URL(string: site), let api = URL(string: origin) else { return }
      await NativeSessionUpgrade.prepare(admin: admin, api: api)
    }
    Constant("clientsPagesVersion") { 1 }
    Function("supportsClientsPage") { (route: String) -> Bool in ClientsPageRoute(route) != nil }
    Constant("sharedChannelsHomeVersion") { 1 }
    Constant("teamPickerVersion") { 1 }
    Function("admit") { (grant: [String: String], origin: String) in
      DispatchQueue.main.async {
        ChatSessions.shared.admit(grant, origin: origin)
        ChatCreationPresenter.dismissIfRetired()
      }
    }
    Function("accounts") { (owner: String, data: String) in
      guard let accounts = try? JSONDecoder().decode([ChatValue].self, from: Data(data.utf8)) else {
        return
      }
      DispatchQueue.main.async { ChatSessions.shared.sessions[owner]?.accounts = accounts }
    }
    Function("retire") { (owner: String) in
      DispatchQueue.main.async {
        ChatSessions.shared.retire(owner)
        ChatCreationPresenter.dismissIfRetired()
      }
    }
    Function("retireScope") { (generation: String) in
      DispatchQueue.main.async {
        ChatSessions.shared.retireScope(generation)
        ChatCreationPresenter.dismissIfRetired()
      }
    }
    Events("onMore", "onCreation", "onStatusInk")
    Function("presentCreation") { (owner: String, palette: [String: String]) in
      DispatchQueue.main.async { [weak self] in
        guard let self, let api = ChatSessions.shared.sessions[owner], let kind = ChatNewItem(path: api.path) else { return }
        ChatCreationPresenter.present(api: api, kind: kind, values: palette,
          from: self.appContext?.utilities?.currentViewController()) { [weak self] id, value in
          self?.sendEvent("onCreation", ["owner": owner, "id": id, "value": value])
        }
      }
    }
    OnCreate {
      let module = self
      Task { @MainActor in
        NativeChatStatusInk.refresh = { [weak module] in module?.sendEvent("onStatusInk", [:]) }
        MoreSheetPresenter.send = { [weak module] event in
          module?.sendEvent("onMore", event)
          if event["type"] as? String == "order", let ids = event["ids"] as? [String],
            let home = ChatSessions.shared.sessions.values.first(where: { $0.path == "/channels-home" }) {
            Task { _ = try? await home.get("/api/auth/me/navigation-sections", "PATCH",
              ["teamId": home.teamID, "order": ids]) }
          }
        }
      }
    }
    Function("updateMorePalette") { (palette: [String: String]) in
      Task { @MainActor in MoreSheetPresenter.update(palette) }
    }
    Function("presentMore") { (json: String, palette: [String: String]) in
      guard let request = try? JSONDecoder().decode(MoreRequest.self, from: Data(json.utf8)) else { return }
      Task { @MainActor in MoreSheetPresenter.present(request, palette: palette) }
    }
    View(ChatSurfaceView.self) {
      Events("onAction")
      Prop("teamPicker") { (view: ChatSurfaceView, json: String?) in
        view.teamPicker.snapshot = json.flatMap { try? JSONDecoder().decode(TeamPickerSnapshot.self, from: Data($0.utf8)) }
      }
      Prop("navigation") { (view: ChatSurfaceView, json: String?) in
        view.setNavigation(json)
      }
      Prop("panel") { (view: ChatSurfaceView, json: String?) in
        view.panel.snapshot = json.flatMap { try? JSONDecoder().decode(ChannelPanelSnapshot.self, from: Data($0.utf8)) }
      }
      Prop("column") { (view: ChatSurfaceView, json: String?) in
        view.column.snapshot = json.flatMap {
          try? JSONDecoder().decode(MenuColumnSnapshot.self, from: Data($0.utf8))
        }
      }
      Prop("palette") { (view: ChatSurfaceView, values: [String: String]) in
        updateChatPalette(view.palette, values)
      }
      Prop("owner") { (view: ChatSurfaceView, owner: String) in view.show(owner) }
    }
  }
}

private struct OpenMessagePresenter: EnvironmentKey {
  static let defaultValue: (String) -> Void = { _ in }
}
private struct NativeClientsPageVisible: EnvironmentKey {
  static let defaultValue = false
}
private struct ChannelSectionAction: EnvironmentKey {
  static let defaultValue: (String) -> Void = { _ in }
}
extension EnvironmentValues {
  var nativeClientsPageVisible: Bool {
    get { self[NativeClientsPageVisible.self] }
    set { self[NativeClientsPageVisible.self] = newValue }
  }

  var channelSectionAction: (String) -> Void {
    get { self[ChannelSectionAction.self] }
    set { self[ChannelSectionAction.self] = newValue }
  }

  var openMessagePresenter: (String) -> Void {
    get { self[OpenMessagePresenter.self] }
    set { self[OpenMessagePresenter.self] = newValue }
  }
}

private typealias ClientsAction = (_ id: String, _ value: String, _ revision: Int) -> Void

private struct NativeClientsBody: View {
  @ObservedObject var api: ChatAPI
  let send: ClientsAction
  var body: some View {
    if let location = api.clientsLocation {
      ClientsPage(api: api, route: location.address, navigate: { send("navigate", $0, location.revision) })
        .onChange(of: location.revision, initial: true) { _, revision in
          api.authorizationFailed = { send("renew", "", revision) }
          send("clients-mounted", "", revision)
        }
    }
  }
}

private struct NativeDestination: View {
  @ObservedObject var registry = ChatSessions.shared
  let owner: String
  let clientsAction: ClientsAction
  let action: (String, String) -> Void
  var body: some View {
    if let api = registry.sessions[owner], api.path == "/channels-home" {
      ChannelsHomeView(api: api, action: action).id(owner)
    } else if let api = registry.sessions[owner], api.clientsLocation != nil {
      NavigationStack {
        NativeClientsBody(api: api, send: clientsAction)
          .navigationBarTitleDisplayMode(.inline)
          .toolbar(.visible, for: .navigationBar)
      }
      .id(owner)
    } else if let api = registry.sessions[owner] {
      ChatWorkspace(api: api, action: action)
        .environment(\.channelSectionAction, { action("channel-section", $0) })
        .environment(\.openMessagePresenter, { action("present-message", $0) })
        .id(owner)
        .onAppear { api.authorizationFailed = { action("renew", "") } }
    }
  }
}
private struct PhoneDestination: Decodable {
  struct Bounds: Decodable { let left, top, width, height: CGFloat }
  let kind, key, address, generation: String
  let parent, owner, menuOwner: String?
  let menu: MenuColumnSnapshot?
  let bounds: Bounds?
  let header: CGFloat
}

private final class PhoneNavigationState: ObservableObject {
  @Published var destination: PhoneDestination?
}

// A single NavigationStack owns the UIKit transition and the interactive edge gesture.
// The web ledger admits destinations. Leaving a route immediately retires its API and commands.
private struct PhoneNavigationView: View {
  @ObservedObject private var registry = ChatSessions.shared
  @ObservedObject var state: PhoneNavigationState
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @StateObject private var menu = MenuColumnState()
  @State private var menuRoute: PhoneDestination?
  @State private var pages: [String: ChatAPI] = [:]
  @State private var path: [String] = []
  @State private var pendingBack: String?
  let clientsAction: (String, String, String, Int) -> Void
  let send: (String, String, String, Int?) -> Void

  private func update(_ route: PhoneDestination?, sessions: [String: ChatAPI]) {
    guard let route else { return }
    if pendingBack == route.key { return }
    if route.kind == "web" {
      path = []
      pages = [:]
      menuRoute = nil
      menu.snapshot = nil
      pendingBack = nil
      return
    }
    if route.kind == "menu" {
      guard let snapshot = route.menu, route.menuOwner != nil else { return }
      let returning = menuRoute?.address == route.address && pendingBack == nil
      menuRoute = route
      menu.snapshot = snapshot
      if !path.isEmpty {
        let outgoing = path.last
        pages = pages.filter { $0.key == outgoing }
        withAnimation(returning && !reduceMotion ? .default : nil) { path = [] }
      }
      pendingBack = nil
      return
    }
    guard let owner = route.owner, let api = sessions[owner], api.generation == route.generation,
      api.presentationPath == route.address else { return }
    pendingBack = nil
    // A semantic Back may replace a deep link. Reuse its already-rendered parent in either case.
    let seen = path.lastIndex { $0 == route.key || pages[$0]?.presentationPath == route.address }
    let key = seen.map { path[$0] } ?? route.key
    if seen == nil && !api.readyForPresentation && route.kind != "clients" { return }
    if pages[key] !== api { pages[key] = api }
    if path.last == key { return }
    let next: [String]
    if let seen { next = Array(path.prefix(through: seen)) }
    else if let last = path.last, pages[last]?.presentationPath == route.parent { next = path + [key] }
    else { next = [key] }
    let outgoing = path.last
    withAnimation(reduceMotion ? nil : .default) { path = next }
    // SwiftUI retains the outgoing destination for the duration of its system pop.
    pages = pages.filter { next.contains($0.key) || $0.key == outgoing }
  }

  var body: some View {
    NavigationStack(path: Binding(get: { path }, set: { next in
      guard next.count < path.count, pendingBack == nil, let route = state.destination,
        let owner = route.owner else { return }
      if route.kind == "clients" {
        // Wait for the shell's accepted Back. A replaced query can retire this gesture in flight.
        guard let key = path.last, let shown = pages[key], shown === registry.sessions[owner],
          let location = shown.clientsLocation, location.address == route.address else { return }
        clientsAction(owner, "back", "", location.revision)
        return
      }
      pendingBack = route.key
      path.removeLast()
      send(owner, "back", "", nil)
    })) {
      ZStack(alignment: .topLeading) {
        palette.list
        if let route = menuRoute, let rect = route.bounds, let owner = route.menuOwner {
          MenuColumnView(state: menu) { revision, id, value in
            send("menu/" + owner, id, value, revision)
          }
          .id(route.menu?.model.id)
          .frame(width: rect.width, height: rect.height)
          .offset(x: rect.left, y: route.header + rect.top)
        }
      }
      .background(NativeChatStatusInkObserver())
      .toolbar(.hidden, for: .navigationBar)
      .navigationDestination(for: String.self) { key in
        if let api = pages[key], api.clientsLocation == nil || registry.sessions[api.owner] === api {
          let action: ChatAction = { id, value in send(api.owner, id, value, nil) }
          Group {
            if api.clientsLocation != nil {
              NativeClientsBody(api: api) { clientsAction(api.owner, $0, $1, $2) }.id(api.owner)
            } else {
              NativeChatPage(api: api, path: api.path, action: action)
            }
          }
            .environment(\.channelSectionAction, { action("channel-section", $0) })
            .environment(\.openMessagePresenter, { action("present-message", $0) })
            .safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: palette.clearance) }
            .toolbar(.visible, for: .navigationBar)
            .onAppear {
              if api.clientsLocation == nil { api.authorizationFailed = { action("renew", "") } }
            }
        }
      }
    }
    .accessibilityIdentifier("nessie.interface.navigation")
    .task(id: registry.sessions[state.destination?.owner ?? ""]?.owner) {
      guard let route = state.destination, route.kind == "chat", let owner = route.owner, let api = registry.sessions[owner],
        !path.contains(where: { pages[$0]?.presentationPath == route.address }), !api.readyForPresentation else { return }
      api.authorizationFailed = { send(owner, "renew", "", nil) }
      // A slow connection still opens a cancellable native screen. Its loader shares this request.
      let reveal = Task { @MainActor in
        try await Task.sleep(for: .milliseconds(350))
        guard api.isActive, state.destination?.owner == owner else { return }
        api.readyForPresentation = true
        update(state.destination, sessions: registry.sessions)
      }
      defer { reveal.cancel() }
      do { _ = try await api.preparePage() }
      catch where !Task.isCancelled { api.preparationProblem = error.localizedDescription }
      catch { return }
      guard !Task.isCancelled, api.isActive, state.destination?.owner == owner else { return }
      api.readyForPresentation = true
      update(state.destination, sessions: registry.sessions)
    }
    .onReceive(state.$destination) { update($0, sessions: ChatSessions.shared.sessions) }
    .onReceive(ChatSessions.shared.$sessions) { update(state.destination, sessions: $0) }
  }
}

private struct LocalizedChatRoot<Content: View>: View {
  @ObservedObject var palette: ChatPalette
  let content: Content

  var body: some View {
    content.environmentObject(palette)
      .environment(\.nativeClientsPageVisible, palette.values["clientsPageVisible"] == "true")
      .environment(\.colorScheme, palette.contentScheme)
      .environment(\.locale, Locale(identifier: palette.values["language"] ?? "en-GB"))
  }
}

@MainActor
enum NativeChatStatusInk {
  static var refresh: (() -> Void)?
}

/// Follow UIKit's appearance callbacks, including a completed or cancelled edge swipe.
struct NativeChatStatusInkObserver: UIViewControllerRepresentable {
  func makeUIViewController(context: Context) -> UIViewController {
    let observer = Observer()
    observer.view.isUserInteractionEnabled = false
    observer.view.accessibilityElementsHidden = true
    return observer
  }

  func updateUIViewController(_ controller: UIViewController, context: Context) {}

  private final class Observer: UIViewController {
    override func viewDidAppear(_ animated: Bool) {
      super.viewDidAppear(animated)
      NativeChatStatusInk.refresh?()
    }
  }
}

/// UIKit can change the status-bar ink while presenting or dismissing a sheet.
/// Tell the shell when it can reassert the ink for the surface behind it.
final class NativeChatSheetController<Content: View>: UIHostingController<Content> {
  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    NativeChatStatusInk.refresh?()
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    NativeChatStatusInk.refresh?()
  }
}

/// The admitted creation session owns the sheet even when its underlying React view changes.
@MainActor
private final class ChatCreationPresenter: NSObject, UIAdaptivePresentationControllerDelegate {
  private static var active: ChatCreationPresenter?

  private let api: ChatAPI
  private let kind: ChatNewItem
  private let action: ChatAction
  private let palette = ChatPalette()
  private var host: UIViewController?
  private var dismissing = false

  private init(api: ChatAPI, kind: ChatNewItem, action: @escaping ChatAction) {
    self.api = api
    self.kind = kind
    self.action = action
    super.init()
  }

  static func present(api: ChatAPI, kind: ChatNewItem, values: [String: String],
    from presenter: UIViewController?, action: @escaping ChatAction) {
    guard api.isActive else { return }
    if let active {
      if active.api.owner == api.owner { updateChatPalette(active.palette, values) }
      return
    }
    guard let presenter, presenter.viewIfLoaded?.window != nil, !presenter.isBeingDismissed else {
      action(kind.cancelAction, "")
      return
    }
    let sheet = ChatCreationPresenter(api: api, kind: kind, action: action)
    updateChatPalette(sheet.palette, values)
    let form = ChatCreate(api: api, kind: kind, cancel: { [weak sheet] in sheet?.dismiss() }) { [weak sheet] path in
      sheet?.dismiss(destination: path)
    }
    let host = NativeChatSheetController(rootView: LocalizedChatRoot(palette: sheet.palette, content: form))
    host.modalPresentationStyle = .pageSheet
    host.presentationController?.delegate = sheet
    sheet.host = host
    active = sheet
    api.authorizationFailed = { action("renew", "") }
    presenter.present(host, animated: true)
  }

  /// Native account, team or document retirement revokes the grant before calling this.
  static func dismissIfRetired() {
    guard let active, !active.api.isActive else { return }
    if active.host == nil { Self.active = nil }
    else { active.dismiss(animated: false) }
  }

  private func dismiss(destination: String? = nil, animated: Bool = true) {
    guard !dismissing, let host else { return }
    dismissing = true
    host.dismiss(animated: animated) { [weak self] in self?.complete(destination: destination) }
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    if !dismissing { complete() }
  }

  private func complete(destination: String? = nil) {
    guard Self.active === self, host != nil else { return }
    host = nil
    // Keep the owner consumed until the web handler retires it. A theme or
    // credential renewal racing the terminal event must not reopen the sheet.
    guard api.isActive else { Self.active = nil; return }
    if let destination { action("navigate", destination) }
    else { action(kind.cancelAction, "") }
  }
}

final class ChatSurfaceView: ExpoView {
  let onAction = EventDispatcher()
  let palette = ChatPalette()
  let column = MenuColumnState()
  let teamPicker = TeamPickerState()
  let panel = ChannelPanelState()
  fileprivate let navigation = PhoneNavigationState()
  private var navigationJSON: String?
  private var tabID: String?
  private var outgoingTab: UIView?
  private var displayedOwner: String?
  private let host = UIHostingController(rootView: AnyView(EmptyView()))
  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    host.view.backgroundColor = .clear
    addSubview(host.view)
  }
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      host.willMove(toParent: nil)
      host.removeFromParent()
    } else if host.parent == nil {
      var next: UIResponder? = self.next
      while let responder = next {
        if let parent = responder as? UIViewController {
          parent.addChild(host)
          host.didMove(toParent: parent)
          break
        }
        next = responder.next
      }
    }
  }
  override func layoutSubviews() {
    super.layoutSubviews()
    if host.view.frame != bounds { host.view.frame = bounds }
  }

  func setNavigation(_ json: String?) {
    guard json != navigationJSON else { return }
    navigationJSON = json
    let next = json.flatMap { try? JSONDecoder().decode(PhoneDestination.self, from: Data($0.utf8)) }
    let incomingTab = next?.menu?.model.id
    // Section tabs replace siblings in place. Let UIKit dissolve the outgoing pixels while
    // the live stack takes the next selection, including rapid re-selection during the fade.
    let switchingTab = incomingTab != nil && tabID != nil && incomingTab != tabID
      && next?.generation == navigation.destination?.generation
    let outgoing = switchingTab && !UIAccessibility.isReduceMotionEnabled && window != nil
      ? host.view.snapshotView(afterScreenUpdates: false) : nil
    if switchingTab || next?.kind != "menu" {
      outgoingTab?.removeFromSuperview()
      outgoingTab = nil
    }
    if next?.kind == "web" { tabID = nil } else if let incomingTab { tabID = incomingTab }
    navigation.destination = next
    guard let outgoing else { return }
    outgoingTab = outgoing
    outgoing.frame = bounds
    outgoing.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    outgoing.isUserInteractionEnabled = false
    outgoing.accessibilityElementsHidden = true
    addSubview(outgoing)
    UIView.animate(withDuration: 0.2, delay: 0, options: [.curveEaseInOut, .allowUserInteraction]) {
      outgoing.alpha = 0
    } completion: { [weak self] _ in
      outgoing.removeFromSuperview()
      if self?.outgoingTab === outgoing { self?.outgoingTab = nil }
    }
  }

  func show(_ owner: String) {
    guard displayedOwner != owner else { return }
    displayedOwner = owner
    if owner == "team-picker" {
      host.rootView = AnyView(LocalizedChatRoot(palette: palette, content: TeamPickerHost(state: teamPicker) {
        [weak self] snapshot, id in
        self?.onAction(["owner": snapshot.owner, "revision": snapshot.revision, "id": id, "value": ""])
      }))
      return
    }
    let emitClients: (String, String, String, Int) -> Void = { [weak self] owner, id, value, revision in
      self?.onAction(["owner": owner, "id": id, "value": value, "clientsRevision": revision])
    }
    if owner == "navigation" {
      host.rootView = AnyView(LocalizedChatRoot(palette: palette, content: PhoneNavigationView(state: navigation, clientsAction: emitClients) {
        [weak self] owner, id, value, revision in
        var event: [String: Any] = ["owner": owner, "id": id, "value": value]
        if let revision { event["columnRevision"] = revision }
        self?.onAction(event)
      }))
      return
    }
    if owner.hasPrefix("panel/") {
      host.rootView = AnyView(LocalizedChatRoot(palette: palette, content: ChannelPanelView(state: panel) { [weak self] revision, id in
        self?.onAction(["owner": owner, "columnRevision": revision, "id": id, "value": ""])
      }))
      return
    }
    if owner.hasPrefix("menu/") || owner.hasPrefix("column/") {
      host.rootView = AnyView(
        LocalizedChatRoot(palette: palette, content: MenuColumnView(state: column) { [weak self] revision, id, target in
          self?.onAction(["owner": owner, "columnRevision": revision, "id": id, "value": target])
        }))
      return
    }
    host.rootView = AnyView(
      LocalizedChatRoot(palette: palette, content: NativeDestination(owner: owner, clientsAction: { emitClients(owner, $0, $1, $2) }) { [weak self] id, value in
        self?.onAction(["owner": owner, "id": id, "value": value])
      }))
  }
}

private final class ChatBundleMarker {}
let nativeStrings =
  Bundle(for: ChatBundleMarker.self).url(forResource: "NessieChatStrings", withExtension: "bundle")
  .flatMap(Bundle.init(url:)) ?? Bundle.main
private let localizedChat = OSAllocatedUnfairLock(
  initialState: ChatLocalization(language: "en-GB", resources: nativeStrings))

private func updateChatPalette(_ palette: ChatPalette, _ values: [String: String]) {
  guard palette.values != values else { return }
  localizedChat.withLock { copy in
    if let language = values["language"], language != copy.language {
      copy = ChatLocalization(language: language, resources: nativeStrings)
    }
  }
  palette.values = values
}

func L(_ key: String) -> String {
  localizedChat.withLock { $0.text(key) }
}

func ClientsText(_ key: String, _ table: String) -> String {
  localizedChat.withLock { $0.text(key, table: table) }
}

func repliesLabel(_ count: Int) -> String {
  localizedChat.withLock { $0.replies(count) }
}

func chatLanguageName() -> String {
  localizedChat.withLock { $0.languageName }
}
