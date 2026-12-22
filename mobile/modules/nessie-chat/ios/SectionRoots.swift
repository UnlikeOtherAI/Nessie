import NessieUI
import SwiftUI
import UIKit

/// What a tab's own screen reads with, and what it last read.
@MainActor
final class SectionSession: ObservableObject {
  @Published var api: ChatAPI?
  let address: String
  /// What the screen showed when it was last here, for this person and team.
  let kept: ChatValue?

  init(_ address: String, scope: CachedHomeScope?) {
    self.address = address
    kept = scope.flatMap { SectionMenuCache.shared.read(address, scope: $0) }
      .flatMap { try? JSONDecoder().decode(ChatValue.self, from: $0) }
  }

  /// The next launch starts from this. It is written down only under the person and team it was read for.
  func keep(_ shown: ChatValue) {
    guard let api, api.isActive,
      let body = try? JSONSerialization.data(withJSONObject: shown.devJSON, options: [.sortedKeys]) else { return }
    SectionMenuCache.shared.save(address, scope: PhoneStackHost.scope(of: api), read: body)
  }
}

/// A read starts again with another session, and when the screen asks for it.
struct SectionReadKey: Equatable {
  let session: ObjectIdentifier?
  let revision: Int

  init(_ api: ChatAPI?, _ revision: Int) {
    session = api.map(ObjectIdentifier.init)
    self.revision = revision
  }
}

/// A tab's first screen that the app draws itself. It asks the page for nothing: what it last read is
/// there at once, and its reads follow with the session.
final class SectionRootController: UIHostingController<AnyView> {
  /// The tabs whose first screen is the app's own, whatever the page would draw there.
  static let addresses: Set<String> = ["/finance", "/projects", "/knowledge-base", "/search"]

  /// True for the first screen itself. An address that asks for more is a screen over it.
  static func draws(_ address: String) -> Bool {
    !address.contains("?") && addresses.contains(SectionAddress.path(address))
  }

  let address: String
  let session: SectionSession
  private let palette: ChatPalette
  private let topBackdrop = StackTopBackdrop()

  init(_ address: String, scope: CachedHomeScope?, palette: ChatPalette, open: @escaping (String) -> Void) {
    self.address = address
    self.palette = palette
    session = SectionSession(address, scope: scope)
    super.init(rootView: AnyView(EmptyView()))
    rootView = AnyView(
      LocalizedChatRoot(
        palette: palette,
        content: SectionRootView(session: session, open: open).environment(\.nessieHostDressesBar, true)))
    navigationItem.backButtonDisplayMode = .minimal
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

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    NativeChatStatusInk.refresh?()
  }
}

private struct SectionRootView: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var session: SectionSession
  let open: (String) -> Void
  @State private var visible = false

  var body: some View {
    page
      .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
      // Reads follow the screen only while it is the one in front.
      .environment(\.nativeClientsPageVisible, visible)
      .environment(\.sectionRoot, true)
      .onAppear { visible = true }
      .onDisappear { visible = false }
      .tint(palette.link)
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("nessie.native.projects")
  }

  @ViewBuilder private var page: some View {
    switch session.address {
    case "/finance":
      FinanceRootPage(
        api: session.api, visible: visible, kept: session.kept, keep: { session.keep($0) }, navigate: open)
    case "/projects":
      ProjectsMenuPage(api: session.api, kept: session.kept, keep: { session.keep($0) }, navigate: open)
    case "/knowledge-base":
      KnowledgeHomePage(api: session.api, kept: session.kept, keep: { session.keep($0) }, navigate: open)
    default: GlobalSearchNativePage(api: session.api, initialQuery: "", initialMode: "fulltext", navigate: open)
    }
  }
}

private struct SectionRootKey: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  /// The page is a tab's first screen: the header every tab shares stands above it.
  var sectionRoot: Bool {
    get { self[SectionRootKey.self] }
    set { self[SectionRootKey.self] = newValue }
  }
}

private struct SectionTitle: ViewModifier {
  @Environment(\.sectionRoot) private var root
  let title: String

  func body(content: Content) -> some View {
    if root { content } else { content.navigationTitle(title) }
  }
}

extension View {
  /// The page's title in the bar, which a tab's first screen does not have.
  func sectionTitle(_ title: String) -> some View { modifier(SectionTitle(title: title)) }
}

extension ChatValue {
  /// The row with only the fields a list draws.
  func only(_ fields: [String]) -> ChatValue {
    guard case .object(let all) = self else { return self }
    return .object(all.filter { fields.contains($0.key) })
  }
}
