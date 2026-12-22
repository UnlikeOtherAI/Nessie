import ExpoModulesCore
import os
import SwiftUI
import UIKit

final class ChatSessions: ObservableObject {
  static let shared = ChatSessions()
  @Published var sessions: [String: ChatAPI] = [:]
  private var drafts: ChatDrafts?

  func admit(_ grant: [String: String], origin: String) {
    guard let owner = grant["owner"] else { return }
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
      // What a sign-in or team had read does not outlive it.
      ChatSeeds.shared.clear()
      Task { @MainActor in ChatAvatarStore.shared.clear(); ChatAvatarImages.clearCache() }
    }
  }

  static func clearCachedHome() {
    ChannelsHomeCache.shared.clearAll()
    SectionMenuCache.shared.clearAll()
    Task { @MainActor in ChatAvatarImages.forgetShown(); await DevSnapshots.shared.clear() }
  }

  func retireScope(_ generation: String) {
    ChatSeeds.shared.clear(generation)
    if drafts?.scope.generation == generation { retire("") }
  }
}

public final class NessieChatModule: Module {
  private func admit(_ grant: [String: String], origin: String) {
    DispatchQueue.main.async {
      ChatSessions.shared.admit(grant, origin: origin)
      ChatCreationPresenter.dismissIfRetired()
    }
  }

  public func definition() -> ModuleDefinition {
    Name("NessieChat")
    Function("isSharedSessionPrepared") { (origin: String) -> Bool in
      guard let api = URL(string: origin) else { return true }
      return NativeSessionUpgrade.isPrepared(api: api)
    }
    AsyncFunction("prepareSharedSession") { (site: String, origin: String) async in
      guard let admin = URL(string: site), let api = URL(string: origin) else { return }
      await NativeSessionUpgrade.prepare(admin: admin, api: api)
    }
    Function("hasCachedHome") { (origin: String) -> Bool in ChannelsHomeCache.shared.hasLastActive(endpoint: origin) }
    Function("clearCachedHome") { ChatSessions.clearCachedHome() }
    Function("readStartupTheme") { () -> String? in ChannelsHomeCache.shared.readStartupTheme() }
    Function("saveStartupTheme") { (json: String) in ChannelsHomeCache.shared.saveStartupTheme(json) }
    Function("readStartupTabs") { () -> String? in ChannelsHomeCache.shared.readStartupTabs() }
    Function("saveStartupTabs") { (json: String) in ChannelsHomeCache.shared.saveStartupTabs(json) }
    Constant("sharedChannelsHomeVersion") { 1 }
    Constant("teamPickerVersion") { 1 }
    // One system navigation stack for every phone screen, web ones included (PhoneStack.swift).
    Constant("phoneStackVersion") { 1 }
    Constant("padStackVersion") { 1 }
    // The Clients sections this build draws natively (Clients/ClientsRoute.swift). The shell
    // advertises them to the page, which routes only those addresses to native screens.
    Constant("clientsSections") { ClientsSection.nativeSections + ["connectedMail"] }
    Constant("clientsLandscapeVersion") { 1 }
    Constant("financeSections") { FinanceRoute.Section.allCases.map(\.rawValue) }
    // The Dev screens this build draws natively (DevRoute.swift), advertised the same way.
    Constant("devSections") { DevSection.nativeSections }
    // The Projects screens this build draws natively (Projects/ProjectsRoute.swift).
    Constant("projectsSections") { ProjectsSection.nativeSections }
    Function("stackMessage") { (json: String) in
      DispatchQueue.main.async { PhoneStackHost.receive(json) }
    }
    Function("admit") { (grant: [String: String], origin: String) in
      self.admit(grant, origin: origin)
    }
    Function("admitClients") { (grant: [String: String], origin: String) -> Bool in
      guard let path = grant["path"],
        ClientsRoute(path: path) != nil || ChatPath.connectedMailRoute(path) != nil
          || DevRoute(path: path) != nil || ProjectsRoute(path: path) != nil
          || FinanceRoute(path) != nil else { return false }
      self.admit(grant, origin: origin)
      return true
    }
    Function("adminScreen") { (owner: String, wire: String) in
      AdminSnapshot.receive(owner: owner, wire: wire)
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
    Events("onMore", "onCreation", "onStatusInk", "onDictation")
    // The message box's dictation asks the app's own dictation engine through these (ChatDictationBridge.swift).
    Constant("dictationVersion") { 1 }
    Function("dictationConnected") { (connected: Bool) in
      DispatchQueue.main.async { MainActor.assumeIsolated { ChatDictationBridge.connect(connected) } }
    }
    Function("dictationReply") { (id: String, json: String) in
      DispatchQueue.main.async { MainActor.assumeIsolated { ChatDictationBridge.reply(id, json) } }
    }
    Function("dictationEvent") { (json: String) in
      DispatchQueue.main.async { MainActor.assumeIsolated { ChatDictationBridge.event(json) } }
    }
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
        ChatDictationBridge.send = { [weak module] command in module?.sendEvent("onDictation", command) }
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
      Prop("panel") { (view: ChatSurfaceView, json: String?) in
        view.panel.snapshot = json.flatMap { try? JSONDecoder().decode(ChannelPanelSnapshot.self, from: Data($0.utf8)) }
      }
      Prop("column") { (view: ChatSurfaceView, json: String?) in
        view.column.snapshot = json.flatMap {
          try? JSONDecoder().decode(MenuColumnSnapshot.self, from: Data($0.utf8))
        }
      }
      Prop("palette") { (view: ChatSurfaceView, values: [String: String]) in
        view.updatePalette(values)
      }
      Prop("owner") { (view: ChatSurfaceView, owner: String) in view.show(owner) }
    }
  }
}

private struct OpenMessagePresenter: EnvironmentKey {
  static let defaultValue: (String) -> Void = { _ in }
}
private struct ChannelSectionAction: EnvironmentKey {
  static let defaultValue: (String) -> Void = { _ in }
}
extension EnvironmentValues {
  var channelSectionAction: (String) -> Void {
    get { self[ChannelSectionAction.self] }
    set { self[ChannelSectionAction.self] = newValue }
  }

  var openMessagePresenter: (String) -> Void {
    get { self[OpenMessagePresenter.self] }
    set { self[OpenMessagePresenter.self] = newValue }
  }
}

private struct NativeDestination: View {
  @ObservedObject var registry = ChatSessions.shared
  let owner: String
  let action: (String, String) -> Void
  var body: some View {
    if let api = registry.sessions[owner], api.path != "/channels-home" {
      ChatWorkspace(api: api, action: action)
        .environment(\.channelSectionAction, { action("channel-section", $0) })
        .environment(\.openMessagePresenter, { action("present-message", $0) })
        .id(owner)
        .onAppear { api.authorizationFailed = { action("renew", "") } }
    }
  }
}
struct LocalizedChatRoot<Content: View>: View {
  @State private var phase: ScenePhase = .inactive
  @ObservedObject var palette: ChatPalette
  let content: Content

  var body: some View {
    content.environmentObject(palette)
      .environment(\.scenePhase, phase)
      .background { ChatWindowPhase(phase: $phase).frame(width: 0, height: 0).accessibilityHidden(true) }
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
    private var lastSize = CGSize.zero
    private var restore: Task<Void, Never>?

    override func viewDidLayoutSubviews() {
      super.viewDidLayoutSubviews()
      guard view.window != nil, view.bounds.size != lastSize else { return }
      lastSize = view.bounds.size
      // UIKit updates its ink again as a sheet expands from medium to large.
      restore?.cancel()
      restore = Task {
        do { try await Task.sleep(for: .milliseconds(150)) } catch { return }
        NativeChatStatusInk.refresh?()
      }
    }

    override func viewDidDisappear(_ animated: Bool) {
      super.viewDidDisappear(animated)
      restore?.cancel()
    }

    override func viewDidAppear(_ animated: Bool) {
      super.viewDidAppear(animated)
      NativeChatStatusInk.refresh?()
    }
  }
}

/// UIKit can change the status-bar ink while presenting or dismissing a sheet.
/// Tell the shell when it can reassert the ink for the surface behind it.
final class NativeChatSheetController<Content: View>: UIHostingController<Content> {
  var onDismiss: (() -> Void)?

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    NativeChatStatusInk.refresh?()
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    NativeChatStatusInk.refresh?()
    if isBeingDismissed { onDismiss?() }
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
    let form = ChatCreate(
      api: api, kind: kind, cancel: { [weak sheet] in sheet?.dismiss() },
      confirm: { [weak sheet] in sheet?.dismiss(confirmed: true) }
    ) { [weak sheet] path in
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

  private func dismiss(destination: String? = nil, confirmed: Bool = false, animated: Bool = true) {
    guard !dismissing, let host else { return }
    dismissing = true
    host.dismiss(animated: animated) { [weak self] in
      self?.complete(destination: destination, confirmed: confirmed)
    }
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    if !dismissing { complete() }
  }

  private func complete(destination: String? = nil, confirmed: Bool = false) {
    guard Self.active === self, host != nil else { return }
    host = nil
    // Keep the owner consumed until the web handler retires it. A theme or
    // credential renewal racing the terminal event must not reopen the sheet.
    guard api.isActive else { Self.active = nil; return }
    if let destination {
      NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
      action("navigate", destination)
    } else if confirmed {
      action("confirm", "")
    } else {
      action(kind.cancelAction, "")
    }
  }
}

final class ChatSurfaceView: ExpoView {
  let onAction = EventDispatcher()
  let palette = ChatPalette(values: ChannelsHomeCache.shared.readStartupPalette())
  let column = MenuColumnState()
  let teamPicker = TeamPickerState()
  let panel = ChannelPanelState()
  private var stack: PhoneStackHost?
  private var displayedOwner: String?
  private let host = UIHostingController(rootView: AnyView(EmptyView()))
  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    host.view.backgroundColor = .clear
    addSubview(host.view)
  }
  private var parentController: UIViewController? {
    var next: UIResponder? = self.next
    while let responder = next {
      if let parent = responder as? UIViewController { return parent }
      next = responder.next
    }
    return nil
  }
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if let stack {
      // The stack lends the WebView back to React when its view leaves the window.
      if window == nil { stack.detach() } else { stack.attach(to: parentController) }
      return
    }
    if window == nil {
      host.willMove(toParent: nil)
      host.removeFromParent()
    } else if host.parent == nil, let parent = parentController {
      parent.addChild(host)
      host.didMove(toParent: parent)
    }
  }
  override func layoutSubviews() {
    super.layoutSubviews()
    if let stack {
      stack.layout(bounds)
      return
    }
    if host.view.frame != bounds { host.view.frame = bounds }
  }

  func updatePalette(_ values: [String: String]) {
    guard updateChatPalette(palette, values) else { return }
    stack?.applyPalette()
  }

  func show(_ owner: String) {
    guard displayedOwner != owner else { return }
    displayedOwner = owner
    if owner == "stack" {
      host.willMove(toParent: nil)
      host.view.removeFromSuperview()
      host.removeFromParent()
      let stack = PhoneStackHost(surface: self, palette: palette) { [weak self] owner, id, value, revision in
        var event: [String: Any] = ["owner": owner, "id": id, "value": value]
        if let revision { event["columnRevision"] = revision }
        self?.onAction(event)
      }
      self.stack = stack
      if window != nil { stack.attach(to: parentController) }
      setNeedsLayout()
      return
    }
    if owner == "team-picker" {
      host.rootView = AnyView(LocalizedChatRoot(palette: palette, content: TeamPickerHost(state: teamPicker) {
        [weak self] snapshot, id in
        self?.onAction(["owner": snapshot.owner, "revision": snapshot.revision, "id": id, "value": ""])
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
      LocalizedChatRoot(palette: palette, content: NativeDestination(owner: owner) { [weak self] id, value in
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

@discardableResult
private func updateChatPalette(_ palette: ChatPalette, _ values: [String: String]) -> Bool {
  guard palette.values != values else { return false }
  localizedChat.withLock { copy in
    if let language = values["language"], language != copy.language {
      copy = ChatLocalization(language: language, resources: nativeStrings)
    }
  }
  palette.values = values
  return true
}

func L(_ key: String) -> String {
  localizedChat.withLock { $0.text(key) }
}

/// A string from a named catalogue in the same bundle and language as `L` (see `LC`).
func localizedText(_ key: String, table: String) -> String {
  localizedChat.withLock { $0.text(key, table: table) }
}

func repliesLabel(_ count: Int) -> String {
  localizedChat.withLock { $0.replies(count) }
}

func chatLocale() -> Locale { localizedChat.withLock { $0.locale } }

func chatLanguageName() -> String { localizedChat.withLock { $0.languageName } }
