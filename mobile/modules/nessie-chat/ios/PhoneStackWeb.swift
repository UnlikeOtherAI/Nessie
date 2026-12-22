import SwiftUI
import UIKit
import WebKit

/// Holds whatever fills it at its own bounds. The WebView's React wrapper also writes that
/// view's frame when its own layout changes, so the container puts it back.
final class WebContainerView: UIView {
  private var observation: NSKeyValueObservation?

  weak var hosted: UIView? {
    didSet {
      observation = hosted?.layer.observe(\.bounds) { [weak self] _, _ in
        DispatchQueue.main.async { self?.pin() }
      }
      pin()
    }
  }

  private func pin() {
    guard let hosted, hosted.superview === self, hosted.frame != bounds else { return }
    hosted.frame = bounds
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    pin()
  }
}

/// The one live admin document. It is created by the app's React WebView and lent to the
/// navigation stack, which shows it inside whichever web screen is on top and keeps it
/// in the window, out of sight, while a native screen is.
@MainActor
final class WebViewKeeper {
  static let wrapperIdentifier = "nessie-admin-webview"

  private(set) weak var webView: WKWebView?
  private(set) weak var host: WebScreenController?
  /// The view React keeps the WebView in, where it returns when the stack lets go of it.
  private weak var origin: UIView?
  /// Keeps the document running, in the window, behind the stack.
  let parking = WebContainerView()

  /// Find the WebView React made, when it exists and is not the one already held.
  func adopt(in window: UIWindow?) -> Bool {
    guard let window, let wrapper = Self.find(in: window, where: { $0.accessibilityIdentifier == Self.wrapperIdentifier }),
      let found = Self.find(in: wrapper, where: { $0 is WKWebView }) as? WKWebView, found !== webView
    else { return webView != nil }
    webView = found
    origin = found.superview
    host = nil
    found.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    park()
    return true
  }

  private static func find(in view: UIView, where matches: (UIView) -> Bool) -> UIView? {
    if matches(view) { return view }
    for child in view.subviews {
      if let found = find(in: child, where: matches) { return found }
    }
    return nil
  }

  private func move(to container: WebContainerView) {
    guard let webView else { return }
    if webView.superview !== container {
      container.insertSubview(webView, at: 0)
    }
    container.hosted = webView
  }

  func attach(to screen: WebScreenController) {
    guard webView != nil else { return }
    if host !== screen { host?.hostedLive = false }
    host = screen
    screen.loadViewIfNeeded()
    screen.hostedLive = true
    move(to: screen.content)
  }

  func park() {
    host?.hostedLive = false
    host = nil
    move(to: parking)
  }

  /// A picture of the page as it stands, for a screen the document is about to leave.
  func picture() -> UIView? {
    guard let webView, webView.window != nil, webView.bounds.width > 0 else { return nil }
    return webView.snapshotView(afterScreenUpdates: false)
  }

  /// Hand the WebView back to the view React keeps it in, where it lives without a navigation stack.
  func release() {
    guard let webView else { return }
    host?.hostedLive = false
    host = nil
    parking.hosted = nil
    if let origin {
      origin.addSubview(webView)
      webView.frame = origin.bounds
    }
    self.webView = nil
  }

  func run(_ script: String) {
    webView?.evaluateJavaScript(script, completionHandler: nil)
  }

  /// A JavaScript call with JSON-encoded arguments, guarded on the function existing.
  func call(_ function: String, _ arguments: [Any]) {
    let encoded = arguments.compactMap { value -> String? in
      guard let data = try? JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed) else { return nil }
      return String(data: data, encoding: .utf8)
    }
    guard encoded.count == arguments.count else { return }
    run("window." + function + " && window." + function + "(" + encoded.joined(separator: ",") + ");true;")
  }
}

/// A native control the page asked for at a place inside its own screen: a conversation's
/// section panel, a list. It belongs to that screen, so it is drawn inside it and moves with it.
struct StackRegion {
  enum Content {
    case panel(ChannelPanelSnapshot)
    case menu(MenuColumnSnapshot)
  }
  let frame: CGRect
  let content: Content
  /// The page's history entry a list was published for; a panel belongs to whatever is on top.
  let routeKey: String?
}

@MainActor
private final class WebRegionHost {
  let panel: ChannelPanelState
  let column: MenuColumnState
  let controller: UIHostingController<AnyView>

  init(owner: String, content: StackRegion.Content, palette: ChatPalette, command: @escaping StackRegionCommand) {
    let panel = ChannelPanelState()
    let column = MenuColumnState()
    self.panel = panel
    self.column = column
    switch content {
    case .panel:
      controller = UIHostingController(rootView: AnyView(LocalizedChatRoot(
        palette: palette,
        content: ChannelPanelView(state: panel) { revision, id in command("panel/" + owner, id, "", revision) })))
    case .menu:
      controller = UIHostingController(rootView: AnyView(LocalizedChatRoot(
        palette: palette,
        content: MenuColumnView(state: column) { revision, id, target in
          command("menu/" + owner, id, target, revision)
        })))
    }
    controller.view.backgroundColor = .clear
  }

  func update(_ region: StackRegion) {
    switch region.content {
    case .panel(let snapshot): panel.snapshot = snapshot
    case .menu(let snapshot): column.snapshot = snapshot
    }
    if controller.view.frame != region.frame { controller.view.frame = region.frame }
  }
}

typealias StackRegionCommand = (_ owner: String, _ id: String, _ value: String, _ revision: Int) -> Void

/// What a web screen is waiting for before it shows the live page again.
enum WebScreenWait: Equatable {
  /// The page announced a layer change with this id and will say when it has drawn it.
  case change(Int)
  /// The page was sent to this history entry and will say when it has drawn it.
  case route(String)
  /// Whatever the page draws next.
  case any
}

/// One web screen in the phone's navigation stack. The live document shows in the screen
/// on top; a screen beneath, or one the document has not reached yet, shows the page's last
/// picture or the work surface's colour until the page says it has drawn.
final class WebScreenController: UIViewController {
  let content = WebContainerView()
  /// The page's layer this screen stands for (`section:depth:key`), once the page has said.
  var layerKey: String?
  /// The page's history entry and address, for routes the page's ledger admitted.
  var ledgerKey: String?
  var address: String?
  var bar: StackBar?
  var barIsRoot = false
  private(set) var wait: WebScreenWait?
  /// A tab the person chose, up before the page is anywhere near it.
  var awaitsRoute = false {
    didSet { if awaitsRoute { spinner.startAnimating() } else { spinner.stopAnimating() } }
  }
  private let spinner = UIActivityIndicatorView(style: .medium)
  var hostedLive = false
  private var picture: UIView?
  private let cover = UIView()
  private var waitTimer: Timer?
  private var regions: [String: WebRegionHost] = [:]
  private let topBackdrop = StackTopBackdrop()
  var surface: UIColor = .systemBackground {
    didSet {
      cover.backgroundColor = surface
      viewIfLoaded?.backgroundColor = surface
    }
  }
  var rail: UIColor = .systemBackground {
    didSet { topBackdrop.update(rail) }
  }
  /// Told when UIKit starts taking this screen away (an edge swipe, a pop).
  var leaving: ((WebScreenController) -> Void)?
  var returned: ((WebScreenController) -> Void)?

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = surface
    topBackdrop.attach(to: view, rail: rail)
    content.translatesAutoresizingMaskIntoConstraints = false
    content.clipsToBounds = true
    view.addSubview(content)
    // The page ends at the keyboard's top edge and runs beneath the tab bar otherwise.
    view.keyboardLayoutGuide.usesBottomSafeArea = false
    NSLayoutConstraint.activate([
      content.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      content.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      content.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      content.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
    ])
    cover.backgroundColor = surface
    cover.isUserInteractionEnabled = false
    cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    cover.frame = content.bounds
    cover.isHidden = wait == nil || picture != nil
    content.addSubview(cover)
    spinner.translatesAutoresizingMaskIntoConstraints = false
    cover.addSubview(spinner)
    NSLayoutConstraint.activate([
      spinner.centerXAnchor.constraint(equalTo: cover.centerXAnchor),
      spinner.centerYAnchor.constraint(equalTo: cover.centerYAnchor)
    ])
  }

  override func viewWillDisappear(_ animated: Bool) {
    super.viewWillDisappear(animated)
    leaving?(self)
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    returned?(self)
  }

  /// Keep what the page shows now on this screen while the document goes elsewhere.
  func freeze(_ snapshot: UIView?) {
    loadViewIfNeeded()
    // A picture this screen already holds is the one the person last saw on it.
    guard picture == nil else { return }
    picture = snapshot
    guard let snapshot else {
      cover.isHidden = false
      content.bringSubviewToFront(cover)
      return
    }
    snapshot.frame = content.bounds
    snapshot.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    snapshot.isUserInteractionEnabled = false
    snapshot.accessibilityElementsHidden = true
    content.addSubview(snapshot)
  }

  var frozen: Bool { picture != nil || (isViewLoaded && !cover.isHidden) }

  /// Hold the picture, or the plain surface, until the page has drawn this screen.
  func hold(until wait: WebScreenWait, timeout: TimeInterval = 0.7) {
    loadViewIfNeeded()
    self.wait = wait
    if picture == nil {
      cover.isHidden = false
      content.bringSubviewToFront(cover)
    }
    waitTimer?.invalidate()
    waitTimer = Timer.scheduledTimer(withTimeInterval: timeout, repeats: false) { [weak self] _ in
      Task { @MainActor in self?.reveal() }
    }
  }

  override func didReceiveMemoryWarning() {
    super.didReceiveMemoryWarning()
    releaseSnapshot()
  }

  /// Drop the retained GPU snapshot when buried deep in the stack or under memory pressure.
  func releaseSnapshot() {
    guard picture != nil else { return }
    picture?.removeFromSuperview()
    picture = nil
    if isViewLoaded && !hostedLive {
      cover.isHidden = false
      content.bringSubviewToFront(cover)
    }
  }

  /// The page has drawn: show the live document.
  func reveal() {
    waitTimer?.invalidate()
    waitTimer = nil
    wait = nil
    guard isViewLoaded, hostedLive else { return }
    picture?.removeFromSuperview()
    picture = nil
    cover.isHidden = true
  }

  /// The native controls the page placed inside this screen, above the page and beneath its picture.
  func show(regions next: [String: StackRegion], palette: ChatPalette, command: @escaping StackRegionCommand) {
    if next.isEmpty && regions.isEmpty { return }
    loadViewIfNeeded()
    for (owner, host) in regions where next[owner] == nil {
      host.controller.willMove(toParent: nil)
      host.controller.view.removeFromSuperview()
      host.controller.removeFromParent()
      regions[owner] = nil
    }
    for (owner, region) in next {
      if let host = regions[owner] {
        host.update(region)
        continue
      }
      let host = WebRegionHost(owner: owner, content: region.content, palette: palette, command: command)
      regions[owner] = host
      addChild(host.controller)
      content.insertSubview(host.controller.view, belowSubview: cover)
      host.controller.didMove(toParent: self)
      host.update(region)
    }
  }

  /// True when this screen answers a "drawn" announcement from the page.
  func settles(id: Int?, key: String?) -> Bool {
    switch wait {
    case .change(let expected): return id == expected
    case .route(let expected): return key == expected
    case .any: return true
    case nil: return false
    }
  }
}
