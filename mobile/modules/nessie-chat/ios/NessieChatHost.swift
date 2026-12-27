#if canImport(NessieSession)
import NessieSession
#endif
import SwiftUI
import UIKit

/// Pure-Swift entry point into `NessieChat` used by the native iOS app without `ExpoModulesCore`.
@MainActor
public enum NessieChatHost {
  public struct Callbacks {
    public var onStatusInk: () -> Void
    public var onDictation: ([String: Any]) -> Void
    public var onShake: () -> Void
    public var onMore: ([String: Any]) -> Void

    public init(
      onStatusInk: @escaping () -> Void = {},
      onDictation: @escaping ([String: Any]) -> Void = { _ in },
      onShake: @escaping () -> Void = {},
      onMore: @escaping ([String: Any]) -> Void = { _ in }
    ) {
      self.onStatusInk = onStatusInk
      self.onDictation = onDictation
      self.onShake = onShake
      self.onMore = onMore
    }
  }

  public static func bootstrap(callbacks: Callbacks) {
    #if canImport(NessieSession)
    let session = SessionAuthority.shared
    ChatSessionSource.current = ChatSessionSource(
      issued: { session.issued($0) },
      renew: { await session.renew($0) }
    )
    #endif
    NativeChatStatusInk.refresh = callbacks.onStatusInk
    ChatDictationBridge.send = callbacks.onDictation
    ShakeReport.send = callbacks.onShake
    MoreSheetPresenter.send = callbacks.onMore
    DrawingOfflineRenderer.install()
    NessieMemoryCoordinator.shared.start()
  }

  public static func hasCachedHome(origin: String) -> Bool {
    ChannelsHomeCache.shared.hasLastActive(endpoint: origin)
  }

  public static func clearCachedHome(keepsReads: Bool) {
    ChatSessions.clearCachedHome(keepsReads: keepsReads)
  }

  public static func forgetPerson(userID: String) throws {
    try ChatVoiceProvisioner.forget(user: userID)
    try PersonStore.forget(userID)
  }

  public static func keepReads(origin: String, user: String, teams: [[String: String]]) {
    ChatSessions.keepReads(origin: origin, user: user, teams: teams)
  }

  public static func mailboxOrder(origin: String, user: String, organization: String, team: String) -> [String] {
    ClientsMailboxOrder.saved(scope: [origin, user, organization, team])
  }

  public static func saveMailboxOrder(
    origin: String, user: String, organization: String, team: String, ids: [String]
  ) {
    ClientsMailboxOrder.save(scope: [origin, user, organization, team], ids: ids)
  }

  public static func readStartupTheme() -> String? { ChannelsHomeCache.shared.readStartupTheme() }
  public static func saveStartupTheme(_ json: String) { ChannelsHomeCache.shared.saveStartupTheme(json) }
  public static func readStartupPalette() -> [String: String] { ChannelsHomeCache.shared.readStartupPalette() }
  public static func readStartupTabs() -> String? { ChannelsHomeCache.shared.readStartupTabs() }
  public static func saveStartupTabs(_ json: String) { ChannelsHomeCache.shared.saveStartupTabs(json) }
  public static func stackMessage(_ json: String) { PhoneStackHost.receive(json) }

  public static func admit(_ grant: [String: String], origin: String) {
    ChatSessions.shared.admit(grant, origin: origin)
    ChatCreationPresenter.dismissIfRetired()
  }

  public static func assistant(_ state: String) { AssistantStore.shared.receive(state) }

  public static func accounts(owner: String, data: String) {
    guard let accounts = try? JSONDecoder().decode([ChatValue].self, from: Data(data.utf8)) else { return }
    ChatSessions.shared.sessions[owner]?.accounts = accounts
  }

  public static func retire(_ owner: String) {
    ChatSessions.shared.retire(owner)
    ChatCreationPresenter.dismissIfRetired()
  }

  public static func retireScope(_ generation: String) {
    ChatSessions.shared.retireScope(generation)
    ShakeReport.forget(generation)
    ChatCreationPresenter.dismissIfRetired()
  }

  public static func takeScreenshot(generation: String) -> Bool { ShakeReport.photograph(for: generation) }
  public static func dictationConnected(_ connected: Bool) { ChatDictationBridge.connect(connected) }
  public static func dictationReply(_ id: String, _ json: String) { ChatDictationBridge.reply(id, json) }
  public static func dictationEvent(_ json: String) { ChatDictationBridge.event(json) }

  public static func presentCreation(
    owner: String, palette: [String: String], from presenter: UIViewController?,
    onAction: @escaping (_ id: String, _ value: String) -> Void
  ) {
    guard let api = ChatSessions.shared.sessions[owner], let kind = ChatNewItem(path: api.path) else { return }
    ChatCreationPresenter.present(api: api, kind: kind, values: palette, from: presenter, action: onAction)
  }

  public static func presentIncomingCall(callID: String, channelID: String) {
    CallRingCenter.shared.present(callID: callID, channelID: channelID)
  }

  public static func updateMorePalette(_ palette: [String: String]) { MoreSheetPresenter.update(palette) }

  public static func presentMore(_ json: String, palette: [String: String]) {
    guard let request = try? JSONDecoder().decode(MoreRequest.self, from: Data(json.utf8)) else { return }
    MoreSheetPresenter.present(request, palette: palette)
  }

  public static func reclaimMemory(background: Bool) {
    NessieMemoryCoordinator.shared.reclaim(background: background)
  }

  public static func dismissMore() { MoreSheetPresenter.dismiss() }
  public static func triggerShake() { ShakeReport.send?() }
  public static func localized(_ key: String) -> String { L(key) }
  public static var supportedLanguages: [String] { ChatLocalization.languages }
}

/// Pure-UIKit surface view that hosts the navigation stack, Team Picker, Family Chrome, or a single
/// page (`ChatWorkspace`) directly inside the native iOS app without `ExpoView`.
@MainActor
public final class NessieChatSurfaceView: UIView {
  public var onAction: (([String: Any]) -> Void)?

  private let palette = ChatPalette(values: ChannelsHomeCache.shared.readStartupPalette())
  private let teamPicker = TeamPickerState()
  private let familyChrome = FamilyChrome()
  private var stack: PhoneStackHost?
  private var displayedOwner: String?
  private let host = UIHostingController(rootView: AnyView(EmptyView()))

  public override init(frame: CGRect) {
    super.init(frame: frame)
    backgroundColor = .clear
    host.view.backgroundColor = .clear
    addSubview(host.view)
  }

  @available(*, unavailable)
  public required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  private var parentController: UIViewController? {
    var next: UIResponder? = self.next
    while let responder = next {
      if let parent = responder as? UIViewController { return parent }
      next = responder.next
    }
    return nil
  }

  public override func didMoveToWindow() {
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

  public override func layoutSubviews() {
    super.layoutSubviews()
    if let stack {
      stack.layout(bounds)
      return
    }
    if host.view.frame != bounds { host.view.frame = bounds }
  }

  public func updatePalette(_ values: [String: String]) {
    guard updateChatPalette(palette, values) else { return }
    stack?.applyPalette()
  }

  public func updateTeamPicker(_ json: String?) {
    teamPicker.snapshot = json.flatMap { try? JSONDecoder().decode(TeamPickerSnapshot.self, from: Data($0.utf8)) }
  }

  public func updateFamilyChrome(_ json: String?) {
    familyChrome.receive(json)
  }

  public func show(_ owner: String) {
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
        self?.onAction?(event)
      }
      self.stack = stack
      if window != nil { stack.attach(to: parentController) }
      setNeedsLayout()
      return
    }
    if owner == "team-picker" {
      host.rootView = AnyView(LocalizedChatRoot(palette: palette, content: TeamPickerHost(state: teamPicker) {
        [weak self] snapshot, id in
        self?.onAction?(["owner": snapshot.owner, "revision": snapshot.revision, "id": id, "value": ""])
      }))
      return
    }
    if owner == "family-chrome" {
      host.rootView = AnyView(LocalizedChatRoot(palette: palette, content: FamilyChromeView(chrome: familyChrome) {
        [weak self] id, value in self?.onAction?(["owner": owner, "id": id, "value": value])
      }))
      return
    }
    host.rootView = AnyView(
      LocalizedChatRoot(palette: palette, content: NativeDestination(owner: owner) { [weak self] id, value in
        self?.onAction?(["owner": owner, "id": id, "value": value])
      }))
  }
}
