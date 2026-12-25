import UIKit

/// Back, forward, recent conversations, alerts and help, as the web's bar has them. The core works out
/// what each may do and says it in the person's language (`mobile/src/core/navigation/history-bar.ts`).
struct StackHistory: Decodable, Equatable {
  struct Place: Decodable, Equatable {
    let id, title: String
  }

  let canBack, canForward: Bool
  let back, forward, recent, noRecent, help: String
  let places: [Place]
}

/// Holds one screen of the list column. SwiftUI empties the toolbar of a screen it hosts itself each time
/// the screen comes up, which left some lists without the history controls.
final class PadListFrame: UIViewController {
  let content: UIViewController

  init(_ content: UIViewController) {
    self.content = content
    super.init(nibName: nil, bundle: nil)
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) { fatalError("init(coder:) is not supported") }

  override var navigationItem: UINavigationItem { content.navigationItem }

  override func viewDidLoad() {
    super.viewDidLoad()
    addChild(content)
    content.view.frame = view.bounds
    content.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(content.view)
    content.didMove(toParent: self)
  }
}

/// The controls stand in a system toolbar under the list column: a column that narrow has no room
/// for them beside its own title, team and account.
extension PadColumns {
  func setHistory(_ next: StackHistory?) {
    history = next
    styleHistoryBar()
    for controller in list.viewControllers { decorate(controller) }
    list.setToolbarHidden(next == nil, animated: false)
  }

  func navigationController(
    _ controller: UINavigationController, willShow shown: UIViewController, animated: Bool
  ) {
    decorate(shown)
  }

  func styleHistoryBar() {
    let appearance = UIToolbarAppearance()
    appearance.configureWithOpaqueBackground()
    appearance.backgroundColor = UIColor(palette.rail)
    list.toolbar.standardAppearance = appearance
    list.toolbar.compactAppearance = appearance
    list.toolbar.scrollEdgeAppearance = appearance
    list.toolbar.tintColor = UIColor(palette.railInk)
    list.toolbar.overrideUserInterfaceStyle = palette.railScheme == .dark ? .dark : .light
  }

  func decorate(_ screen: UIViewController) {
    guard let history else {
      screen.toolbarItems = nil
      return
    }
    let back = control("chevron.backward", history.back, enabled: history.canBack, value: "back")
    let forward = control("chevron.forward", history.forward, enabled: history.canForward, value: "forward")
    let places = history.places.map { place in
      UIAction(title: place.title, image: UIImage(systemName: "number")) { [weak self] _ in
        self?.toShell("history", "open:" + place.id)
      }
    }
    let empty = [UIAction(title: history.noRecent, attributes: .disabled) { _ in }]
    let recent = UIBarButtonItem(
      title: nil, image: UIImage(systemName: "clock.arrow.circlepath"), primaryAction: nil,
      menu: UIMenu(title: history.recent, children: places.isEmpty ? empty : places))
    recent.accessibilityLabel = history.recent
    let help = control("questionmark.circle", history.help, enabled: true, value: "help")
    // A family's tabs have no alerts bell on the web.
    let family = activeSectionKey.hasPrefix("family")
    screen.toolbarItems = [back, forward, .flexibleSpace(), recent, .flexibleSpace()]
      + (family ? [] : [alerts(), .flexibleSpace()]) + [help]
  }

  /// The web's wide bar also holds Alerts, with how many wait.
  private func alerts() -> UIBarButtonItem {
    let count = ShellAttentionControl.count(
      unread: Int(palette.values["unreadAlerts"] ?? "") ?? 0, reminder: palette.values["billingReminder"])
    let marked: Bool
    if #available(iOS 26.0, *) { marked = false } else { marked = count > 0 }
    let item = control(marked ? "bell.badge" : "bell", L("Alerts"), enabled: true, value: "alerts")
    if #available(iOS 26.0, *), count > 0 { item.badge = .count(count) }
    if count > 0 { item.accessibilityValue = String(count) }
    return item
  }

  private func control(_ symbol: String, _ label: String, enabled: Bool, value: String) -> UIBarButtonItem {
    let item = UIBarButtonItem(
      title: nil, image: UIImage(systemName: symbol),
      primaryAction: UIAction { [weak self] _ in self?.toShell("history", value) }, menu: nil)
    item.accessibilityLabel = label
    item.isEnabled = enabled
    return item
  }
}
