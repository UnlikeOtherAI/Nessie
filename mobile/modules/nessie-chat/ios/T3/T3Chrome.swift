import UIKit

/// A screen that may stand on T3's own paper.
protocol T3Dressed: UIViewController {
  var wearsT3: Bool { get }
}

/// The bar over a coding session, and on a phone over the list of them. T3 lets the page show through its bar, so on a
/// phone these screens take their own paper there. A tablet's bar runs over every column and keeps the app's colour.
@MainActor
enum T3Chrome {
  static let phone = UIDevice.current.userInterfaceIdiom == .phone

  static func wears(_ address: String) -> Bool {
    guard phone else { return false }
    let path = ChatPath.pathname(address)
    if path == "/dev/sessions" { return true }
    if path.hasPrefix("/admin/computers/"), path.contains("/sessions/") { return address.contains("source=local-t3") }
    guard let route = DevRoute(path: address) else { return false }
    return route.section == .t3Session || (route.section == .session && route.query["source"] == "local-t3")
  }

  static func look(_ palette: ChatPalette) -> T3Look { T3Look(dark: palette.contentScheme == .dark) }

  static func paper(_ palette: ChatPalette) -> UIColor { UIColor(look(palette)[.screen]) }

  static func dress(_ item: UINavigationItem, _ palette: ChatPalette) {
    let look = look(palette)
    let clear = UINavigationBarAppearance()
    clear.configureWithTransparentBackground()
    let words: [NSAttributedString.Key: Any] = [
      .foregroundColor: UIColor(look[.foreground]), .font: UIFont.systemFont(ofSize: 17, weight: .bold)
    ]
    clear.titleTextAttributes = words
    item.scrollEdgeAppearance = clear
    item.compactScrollEdgeAppearance = clear
    var scrolled = clear
    // From iOS 26 the system blurs what passes under a clear bar.
    if #unavailable(iOS 26.0) {
      scrolled = UINavigationBarAppearance()
      scrolled.configureWithDefaultBackground()
      scrolled.backgroundColor = paper(palette).withAlphaComponent(0.8)
      scrolled.shadowColor = .clear
      scrolled.titleTextAttributes = words
    }
    item.standardAppearance = scrolled
    item.compactAppearance = scrolled
    (item.leftBarButtonItem?.customView as? UILabel)?.textColor = UIColor(look[.foreground])
  }

  /// The list's bar: its name beside Back, where T3 has its own, and search at the end.
  static func list(_ item: UINavigationItem, title: String, palette: ChatPalette, press: @escaping () -> Void) {
    let label = UILabel()
    label.text = title
    label.font = .systemFont(ofSize: 21, weight: .bold)
    label.textColor = UIColor(look(palette)[.foreground])
    label.accessibilityTraits = .header
    let name = UIBarButtonItem(customView: label)
    if #available(iOS 26.0, *) { name.hidesSharedBackground = true }
    item.title = title
    item.titleView = UIView()
    item.leftItemsSupplementBackButton = true
    item.leftBarButtonItem = name
    let find = UIAction(title: L("Search"), image: UIImage(systemName: "magnifyingglass")) { _ in press() }
    item.rightBarButtonItems = [UIBarButtonItem(primaryAction: find)]
  }
}
