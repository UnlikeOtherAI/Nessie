import ExpoModulesCore
import SwiftUI

extension Notification.Name {
  static let chatChannelsSelected = Notification.Name("nessie.chat.channelsSelected")
}

private final class ChatSessions: ObservableObject {
  static let shared = ChatSessions()
  @Published var sessions: [String: ChatAPI] = [:]
  func retire(_ owner: String) {
    for id in Array(sessions.keys) where owner.isEmpty || id == owner {
      sessions.removeValue(forKey: id)?.retire()
    }
  }
}

public final class NessieChatModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NessieChat")
    Function("admit") { (grant: [String: String], origin: String) in
      DispatchQueue.main.async {
        guard let owner = grant["owner"] else { return }
        if let existing = ChatSessions.shared.sessions[owner] {
          existing.renew(grant, origin)
        } else if let api = ChatAPI(grant, origin) {
          ChatSessions.shared.sessions[owner] = api
        }
      }
    }
    Function("returnToChannels") {
      DispatchQueue.main.async {
        NotificationCenter.default.post(name: .chatChannelsSelected, object: nil)
      }
    }
    Function("accounts") { (owner: String, data: String) in
      guard let accounts = try? JSONDecoder().decode([ChatValue].self, from: Data(data.utf8)) else {
        return
      }
      DispatchQueue.main.async { ChatSessions.shared.sessions[owner]?.accounts = accounts }
    }
    Function("retire") { (owner: String) in
      DispatchQueue.main.async { ChatSessions.shared.retire(owner) }
    }
    View(ChatSurfaceView.self) {
      Events("onAction")
      Prop("column") { (view: ChatSurfaceView, json: String?) in
        view.column.snapshot = json.flatMap {
          try? JSONDecoder().decode(MenuColumnSnapshot.self, from: Data($0.utf8))
        }
      }
      Prop("palette") { (view: ChatSurfaceView, values: [String: String]) in
        if view.palette.values != values { view.palette.values = values }
      }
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
    if let api = registry.sessions[owner] {
      ChatWorkspace(api: api, action: action)
        .environment(\.openMessagePresenter, { action("present-message", $0) })
        .id(owner)
        .onAppear { api.authorizationFailed = { action("renew", "") } }
    }
  }
}
final class ChatSurfaceView: ExpoView {
  let onAction = EventDispatcher()
  let palette = ChatPalette()
  let column = MenuColumnState()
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
  func show(_ owner: String) {
    guard displayedOwner != owner else { return }
    displayedOwner = owner
    if owner.hasPrefix("column/") {
      host.rootView = AnyView(
        MenuColumnView(state: column) { [weak self] revision, id, target in
          self?.onAction(["owner": owner, "columnRevision": revision, "id": id, "value": target])
        }.environmentObject(palette))
      return
    }
    host.rootView = AnyView(
      NativeDestination(owner: owner) { [weak self] id, value in
        self?.onAction(["owner": owner, "id": id, "value": value])
      }.environmentObject(palette))
  }
}

private final class ChatBundleMarker {}
let nativeStrings =
  Bundle(for: ChatBundleMarker.self).url(forResource: "NessieChatStrings", withExtension: "bundle")
  .flatMap(Bundle.init(url:)) ?? Bundle.main
func L(_ key: String) -> String {
  nativeStrings.localizedString(forKey: key, value: key, table: "NativeChat")
}
func repliesLabel(_ count: Int) -> String {
  let language = nativeStrings.preferredLocalizations.first ?? "en"
  return String(format: L("%lld replies"), locale: Locale(identifier: language), Int64(count))
}
