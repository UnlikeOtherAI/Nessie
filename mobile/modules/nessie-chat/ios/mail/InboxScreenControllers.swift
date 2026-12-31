import SwiftUI
import UIKit

@MainActor
enum MailComposeSheetPresenter {
  @discardableResult
  static func present(
    api: ChatAPI,
    target: ChatPath.MailComposeRouteTarget,
    palette: ChatPalette,
    from presenter: UIViewController?,
    onSent: (() -> Void)? = nil,
    onDismiss: (() -> Void)? = nil,
    navigate: @escaping (String) -> Void
  ) -> UIViewController? {
    guard api.isActive, let presenter, presenter.viewIfLoaded?.window != nil else { return nil }
    let root = findTopPresented(from: presenter)
    // A link in the sheet closes it first: the page it leads to must not open behind it.
    weak var presented: UIViewController?
    let sheet = NativeMailComposeSheet(api: api, target: target, onSent: onSent) { path in
      if let presented { presented.dismiss(animated: true) { navigate(path) } } else { navigate(path) }
    }
    let controller = NativeChatSheetController(rootView: LocalizedChatRoot(palette: palette, content: sheet))
    presented = controller
    controller.modalPresentationStyle = .pageSheet
    controller.onDismiss = onDismiss
    root.present(controller, animated: true)
    return controller
  }

  private static func findTopPresented(from root: UIViewController) -> UIViewController {
    var top = root
    while let presented = top.presentedViewController, !presented.isBeingDismissed {
      top = presented
    }
    return top
  }
}

/// Hosts native Inbox/Mail views inside `PhoneStackHost` (iPhone) and `PadColumns` (iPad).
final class InboxScreenController: StackPageController {
  private(set) var api: ChatAPI
  private(set) var path: String
  private(set) var inboxRoute: ChatPath.InboxRoute
  var ledgerKey: String?
  var selectedThreadID: String?
  private let palette: ChatPalette
  private let topBackdrop = StackTopBackdrop()
  private let action: (InboxScreenController, String, String) -> Void

  var homeOwned: Bool { ledgerKey == nil }

  init(
    api: ChatAPI,
    path: String,
    route: ChatPath.InboxRoute,
    ledgerKey: String?,
    palette: ChatPalette,
    action: @escaping (InboxScreenController, String, String) -> Void
  ) {
    self.api = api
    self.path = path
    self.inboxRoute = route
    self.ledgerKey = ledgerKey
    self.palette = palette
    self.action = action
    super.init(rootView: AnyView(EmptyView()))
    navigationItem.backButtonDisplayMode = .minimal
    render()
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  func bind(
    _ next: ChatAPI,
    path: String,
    route: ChatPath.InboxRoute,
    ledgerKey: String?,
    selectedThreadID: String? = nil
  ) {
    self.ledgerKey = ledgerKey
    let changed = next !== api || self.path != path || self.inboxRoute != route
      || self.selectedThreadID != selectedThreadID
    self.api = next
    self.path = path
    self.inboxRoute = route
    self.selectedThreadID = selectedThreadID
    if changed { render() }
  }

  func updateSurface(_ color: UIColor, rail: UIColor) {
    viewIfLoaded?.backgroundColor = color
    topBackdrop.update(rail)
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(palette.surface)
    topBackdrop.attach(to: view, rail: UIColor(palette.rail))
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    topBackdrop.sendToBack(in: view)
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    NativeChatStatusInk.refresh?()
  }

  func dispose() {
    api.authorizationFailed = nil
    rootView = AnyView(EmptyView())
  }

  private func render() {
    let send: (String, String) -> Void = { [weak self] id, value in
      guard let self else { return }
      self.action(self, id, value)
    }
    let navigate: (String) -> Void = { path in send("navigate", path) }
    let openCompose: (ChatPath.MailComposeRouteTarget) -> Void = { [weak self] target in
      guard let self else { return }
      // Prefilled mailto content stays in the sheet, outside the navigation URL.
      if !self.homeOwned, ChatPath.connectedMailRoute(self.path) != nil,
        target.to == nil, target.subject == nil, target.body == nil {
        send("navigate", ChatPath.canonicalPath(for: .mailCompose(target)))
      } else {
        MailComposeSheetPresenter.present(
          api: self.api, target: target, palette: self.palette, from: self, navigate: navigate)
      }
    }
    let contentView: AnyView
    switch inboxRoute {
    case .mailAccounts:
      contentView = AnyView(NativeMailAccountsView(api: api, navigate: navigate))
    case .mailInbox(let account, let folder, let filter):
      let tab = filter.flatMap(MailFilterTab.init(rawValue:)) ?? .all
      contentView = AnyView(
        NativeMailInboxView(
          api: api,
          account: account,
          folder: folder,
          filter: tab,
          usesExternalNavigation: true,
          routesFolderSelection: !homeOwned && ChatPath.connectedMailRoute(path) != nil,
          selectedThreadKey: selectedThreadID,
          navigate: navigate,
          openCompose: openCompose
        )
      )
    case .mailThread(let account, let threadID, let folder):
      contentView = AnyView(
        NativeMailThreadView(
          api: api,
          accountRef: account,
          threadID: threadID,
          folder: folder,
          navigate: navigate,
          openCompose: openCompose,
          onArchivedOrTrashed: { send("close-thread", "") }
        )
      )
    case .mailCompose(let target):
      contentView = AnyView(
        NativeMailInboxView(
          api: api,
          account: target.account,
          folder: target.folder,
          filter: .all,
          usesExternalNavigation: true,
          routesFolderSelection: !homeOwned && ChatPath.connectedMailRoute(path) != nil,
          selectedThreadKey: selectedThreadID,
          navigate: navigate,
          openCompose: openCompose
        )
        .onAppear { [weak self] in
          guard let self else { return }
          MailComposeSheetPresenter.present(
            api: self.api, target: target, palette: self.palette, from: self, navigate: navigate)
        }
      )
    case .threads:
      contentView = AnyView(
        NativeThreadsInboxView(api: api, navigate: navigate, bar: nil)
          .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
      )
    case .unread(let scope):
      contentView = AnyView(
        NativeUnreadTriageView(api: api, scope: scope, path: path, navigate: navigate, bar: nil)
          .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
      )
    }
    rootView = AnyView(LocalizedChatRoot(
      palette: palette,
      content: contentView.id(path).id(ObjectIdentifier(api)).modifier(AssistantToolbar(owner: api.owner))))
    api.authorizationFailed = { send("renew", "") }
  }
}

/// Floor detail screen for iPad Column 3 when Column 2 shows an inbox/triage list and no item is selected yet.
final class PadInboxPlaceholderController: UIHostingController<AnyView> {
  private let palette: ChatPalette
  private let topBackdrop = StackTopBackdrop()

  init(palette: ChatPalette) {
    self.palette = palette
    super.init(rootView: AnyView(EmptyView()))
    navigationItem.backButtonDisplayMode = .minimal
    let placeholder = ContentUnavailableView(L("Select a conversation"), systemImage: "envelope.open")
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(palette.surface.ignoresSafeArea(edges: .bottom))
    rootView = AnyView(LocalizedChatRoot(palette: palette, content: placeholder))
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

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
