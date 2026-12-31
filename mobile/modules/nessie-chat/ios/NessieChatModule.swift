import ExpoModulesCore
#if canImport(NessieSession)
// The probe apps (mobile/test) share the rest of this file and are built without the session module.
import NessieSession
#endif
import os
import SwiftUI
import UIKit

public final class NessieChatModule: Module {
  private func admit(_ grant: [String: String], origin: String) {
    DispatchQueue.main.async {
      ChatSessions.shared.admit(grant, origin: origin)
      ChatCreationPresenter.dismissIfRetired()
    }
  }

  public func definition() -> ModuleDefinition {
    Name("NessieChat")
    Function("hasCachedHome") { (origin: String) -> Bool in ChannelsHomeCache.shared.hasLastActive(endpoint: origin) }
    Function("clearCachedHome") { (keepsReads: Bool) in ChatSessions.clearCachedHome(keepsReads: keepsReads) }
    Function("forgetPerson") { (userId: String) in
      DispatchQueue.main.async { MainActor.assumeIsolated { HomeWidgetLibrary.shared.forget(userId) } }
      try ChatVoiceProvisioner.forget(user: userId)
      try PersonStore.forget(userId)
    }
    Function("keepReads") { (origin: String, user: String, teams: [[String: String]]) in
      ChatSessions.keepReads(origin: origin, user: user, teams: teams)
    }
    Function("mailboxOrder") { (origin: String, user: String, organization: String, team: String) -> [String] in
      ClientsMailboxOrder.saved(scope: [origin, user, organization, team])
    }
    Function("saveMailboxOrder") { (origin: String, user: String, organization: String, team: String, ids: [String]) in
      ClientsMailboxOrder.save(scope: [origin, user, organization, team], ids: ids)
    }
    Function("readStartupTheme") { () -> String? in ChannelsHomeCache.shared.readStartupTheme() }
    Function("saveStartupTheme") { (json: String) in ChannelsHomeCache.shared.saveStartupTheme(json) }
    Function("readStartupTabs") { () -> String? in ChannelsHomeCache.shared.readStartupTabs() }
    Function("saveStartupTabs") { (json: String) in ChannelsHomeCache.shared.saveStartupTabs(json) }
    Function("stackMessage") { (json: String) in
      DispatchQueue.main.async { PhoneStackHost.receive(json) }
    }
    Function("admit") { (grant: [String: String], origin: String) in
      self.admit(grant, origin: origin)
    }
    // Help and the assistant, as JSON (Assistant/AssistantState.swift).
    Function("assistant") { (state: String) in
      DispatchQueue.main.async { MainActor.assumeIsolated { AssistantStore.shared.receive(state) } }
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
        MainActor.assumeIsolated { ShakeReport.forget(generation) }
        ChatCreationPresenter.dismissIfRetired()
      }
    }
    // Light or dark as the device has it; the window has what the theme needs (SystemAppearance.swift).
    Function("readSystemDark") { () -> Bool? in SystemAppearance.isDark }
    Events("onMore", "onCreation", "onStatusInk", "onDictation", "onDrawing", "onShake", "onSystemAppearance")
    AsyncFunction("takeScreenshot") { (generation: String) async -> Bool in
      await MainActor.run { ShakeReport.photograph(for: generation) }
    }
    // The message box's dictation asks the app's own dictation engine through these (ChatDictationBridge.swift).
    Function("dictationConnected") { (connected: Bool) in
      DispatchQueue.main.async { MainActor.assumeIsolated { ChatDictationBridge.connect(connected) } }
    }
    Function("dictationReply") { (id: String, json: String) in
      DispatchQueue.main.async { MainActor.assumeIsolated { ChatDictationBridge.reply(id, json) } }
    }
    Function("dictationEvent") { (json: String) in
      DispatchQueue.main.async { MainActor.assumeIsolated { ChatDictationBridge.event(json) } }
    }
    // Pages made elsewhere are read by the app's JavaScript (Docs/DrawingReader.swift).
    Function("drawingConnected") { (connected: Bool) in
      DispatchQueue.main.async { MainActor.assumeIsolated { DrawingReader.connect(connected) } }
    }
    Function("drawingReply") { (id: String, json: String) in DrawingReader.receive(id, json) }
    Function("presentCreation") { (owner: String, palette: [String: String]) in
      DispatchQueue.main.async { [weak self] in
        guard let self, let api = ChatSessions.shared.sessions[owner], let kind = ChatNewItem(path: api.path) else { return }
        ChatCreationPresenter.present(api: api, kind: kind, values: palette,
          from: self.appContext?.utilities?.currentViewController()) { [weak self] id, value in
          self?.sendEvent("onCreation", ["owner": owner, "id": id, "value": value])
        }
      }
    }
    // The part of the app that handles push opens a call's ring screen from a notification tap.
    Function("presentIncomingCall") { (callId: String, channelId: String) in
      DispatchQueue.main.async { CallRingCenter.shared.present(callID: callId, channelID: channelId) }
    }
    OnCreate {
      let module = self
      Task { @MainActor in
        let session = SessionAuthority.shared
        ChatSessionSource.current = ChatSessionSource(
          issued: { session.issued($0) }, renew: { await session.renew($0) })
        NativeChatStatusInk.refresh = { [weak module] in module?.sendEvent("onStatusInk", [:]) }
        ChatDictationBridge.send = { [weak module] command in module?.sendEvent("onDictation", command) }
        SystemAppearance.changed = { [weak module] in module?.sendEvent("onSystemAppearance", [:]) }
        ShakeReport.send = { [weak module] in module?.sendEvent("onShake", [:]) }
        DrawingReader.send = { [weak module] request in module?.sendEvent("onDrawing", request) }
        MoreSheetPresenter.send = { [weak module] event in
          module?.sendEvent("onMore", event)
        }
        NessieMemoryCoordinator.shared.start()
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
      Prop("palette") { (view: ChatSurfaceView, values: [String: String]) in
        view.updatePalette(values)
      }
      // Nessie Family's tab bar or side column, as JSON (Family/App/FamilyChrome.swift).
      Prop("column") { (view: ChatSurfaceView, json: String?) in view.familyChrome.receive(json) }
      Prop("owner") { (view: ChatSurfaceView, owner: String) in view.show(owner) }
    }
  }
}

private struct OpenMessagePresenter: EnvironmentKey {
  static let defaultValue: (String) -> Void = { _ in }
}
extension EnvironmentValues {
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
      .modifier(ChosenTextSize(choice: palette.values["textSize"]))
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
  /// Tracks a dismissed owner until retired so theme/token renewals do not reopen it without retaining the presenter.
  private static var consumedOwner: String?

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
    guard api.isActive, consumedOwner != api.owner else { return }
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
    if let owner = consumedOwner, ChatSessions.shared.sessions[owner]?.isActive != true {
      consumedOwner = nil
    }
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
    Self.active = nil
    api.authorizationFailed = nil
    // Keep only the owner ID consumed until the core retires it; release the presenter and API immediately.
    guard api.isActive else { return }
    Self.consumedOwner = api.owner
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
  let teamPicker = TeamPickerState()
  let familyChrome = FamilyChrome()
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
    if owner == "stack" || owner == "family-stack" {
      host.willMove(toParent: nil)
      host.view.removeFromSuperview()
      host.removeFromParent()
      let stack = PhoneStackHost(surface: self, palette: palette, family: owner == "family-stack") {
        [weak self] owner, id, value, revision in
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
    if owner == "family-chrome" {
      host.rootView = AnyView(LocalizedChatRoot(palette: palette, content: FamilyChromeView(chrome: familyChrome) {
        [weak self] id, value in self?.onAction(["owner": owner, "id": id, "value": value])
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
let localizedChat = OSAllocatedUnfairLock(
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
  palette.dressFamily()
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
