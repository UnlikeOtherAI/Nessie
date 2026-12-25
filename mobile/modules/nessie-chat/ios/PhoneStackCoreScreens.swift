import NessieUI
import SwiftUI
import UIKit

/// An address no screen of this build draws, a defect the core reports. The person is told in words and
/// goes back; nothing opens a browser.
final class CoreMissingScreenController: UIHostingController<AnyView> {
  private let palette: ChatPalette
  private let topBackdrop = StackTopBackdrop()

  init(title: String, message: String?, palette: ChatPalette) {
    self.palette = palette
    super.init(rootView: AnyView(EmptyView()))
    navigationItem.backButtonDisplayMode = .minimal
    rootView = AnyView(LocalizedChatRoot(palette: palette, content: MissingScreen(title: title, message: message)))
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

private struct MissingScreen: View {
  @EnvironmentObject private var palette: ChatPalette
  let title: String
  let message: String?

  var body: some View {
    NessieScreen {
      NessieEmptyState(title, message: message, icon: .info)
    }
    .nessieTheme(palette.conversationTheme)
    .environment(\.nessieHostDressesBar, true)
    .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
    .accessibilityIdentifier("nessie.interface.missing")
  }
}

private struct ListColumn: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  /// The view stands in the iPad's list column, so a section's first address draws its menu there.
  var nativeListColumn: Bool {
    get { self[ListColumn.self] }
    set { self[ListColumn.self] = newValue }
  }
}

/// The address open beside the list column, for a list that marks its row.
final class CoreListSelection: ObservableObject {
  @Published var current: String?
}

private struct FamilyChatColumn: View {
  @ObservedObject var selection: CoreListSelection
  let api: ChatAPI
  let navigate: (String) -> Void

  var body: some View { FamilyChatsPage(api: api, navigate: navigate, current: selection.current) }
}

private struct FamilyNotesColumn: View {
  @ObservedObject var selection: CoreListSelection
  let screen: FamilyScreen

  var body: some View { FamilyNotesShelves(screen: screen, current: selection.current) }
}

/// The Projects or Finance menu in the colours of the app's own navigation, like the lists of the other sections.
struct ListColumnLook: ViewModifier {
  @EnvironmentObject private var palette: ChatPalette

  func body(content: Content) -> some View { content.nessieScope(.navigation).nessieAppearance(palette) }
}

/// The Projects or Finance menu, or Nessie Family's chats or notes, in the iPad's list column. Each reads its own rows.
final class CoreListController: UIHostingController<AnyView> {
  let owner: String
  let selection = CoreListSelection()
  private let palette: ChatPalette
  private let topBackdrop = StackTopBackdrop()

  init(section: String, api: ChatAPI, palette: ChatPalette, action: @escaping (String, String) -> Void) {
    owner = api.owner
    self.palette = palette
    super.init(rootView: AnyView(EmptyView()))
    navigationItem.backButtonDisplayMode = .minimal
    api.authorizationFailed = { action("renew", "") }
    let selection = selection
    let list = Group {
      if section == "family-chat" {
        FamilyChatColumn(selection: selection, api: api) { action("navigate", $0) }
      } else if section == "family-notes", let route = FamilyRoute(path: FamilyRoute.notes) {
        FamilyNotesColumn(selection: selection, screen: FamilyScreen(api: api, route: route, action: action))
      } else if section == "projects" {
        ProjectsMenuPage(api: api) { action("navigate", $0) }.modifier(ListColumnLook())
      } else if let route = FinanceRoute("/finance") {
        FinancePage(api: api, route: route, action: action)
      }
    }
    .environment(\.nativeListColumn, true)
    .environment(\.nessieHostDressesBar, true)
    .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
    rootView = AnyView(LocalizedChatRoot(palette: palette, content: list))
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
}
