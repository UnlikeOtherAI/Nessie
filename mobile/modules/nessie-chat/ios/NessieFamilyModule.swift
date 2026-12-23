import Combine
import ExpoModulesCore
import UIKit

/// The Nessie Family app as one native view. React Native mounts it and hands it only what the
/// app's shell knows: where the API is, this installation's push address, and a link or an alert
/// the system opened the app with. Everything a person sees is drawn here; none of it is a web
/// page, and the only browser step is the sign-in sheet.
public final class NessieFamilyModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NessieFamily")
    View(FamilyAppView.self) {
      // Told when somebody signs in or out, so the app asks for alerts only once there is
      // somebody to alert.
      Events("onSession")
      Prop("endpoint") { (view: FamilyAppView, origin: String) in view.start(origin) }
      Prop("device") { (view: FamilyAppView, fields: [String: String]?) in view.register(fields ?? [:]) }
      // `serial` tells two openings of the same address apart.
      Prop("link") { (view: FamilyAppView, link: [String: String]?) in
        view.open(link?["path"] ?? "", serial: link?["serial"] ?? "")
      }
    }
  }
}

final class FamilyAppView: ExpoView {
  let onSession = EventDispatcher()
  private var root: FamilyRootController?
  private var watching: AnyCancellable?
  private var origin = ""
  private var device: FamilyDevice?
  private var opened = ""

  private var parentController: UIViewController? {
    var next: UIResponder? = self.next
    while let responder = next {
      if let parent = responder as? UIViewController { return parent }
      next = responder.next
    }
    return nil
  }

  func start(_ origin: String) {
    guard origin != self.origin, let endpoint = URL(string: origin), endpoint.host != nil,
      ["https", "http"].contains(endpoint.scheme)
    else { return }
    self.origin = origin
    if let root {
      root.willMove(toParent: nil)
      root.view.removeFromSuperview()
      root.removeFromParent()
    }
    let next = FamilyRootController(endpoint: endpoint)
    root = next
    next.view.frame = bounds
    addSubview(next.view)
    attach()
    next.register(device: device)
    watching = next.session.$phase.map { $0 == .signedIn }.removeDuplicates()
      .receive(on: DispatchQueue.main)
      .sink { [weak self] signedIn in self?.onSession(["signedIn": signedIn]) }
  }

  func register(_ fields: [String: String]) {
    device = FamilyDevice(fields)
    root?.register(device: device)
  }

  func open(_ path: String, serial: String) {
    guard !path.isEmpty, serial != opened else { return }
    opened = serial
    root?.open(path)
  }

  private func attach() {
    guard let root, window != nil, root.parent == nil, let parent = parentController else { return }
    parent.addChild(root)
    root.didMove(toParent: parent)
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      root?.willMove(toParent: nil)
      root?.removeFromParent()
    } else {
      attach()
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if let view = root?.view, view.frame != bounds { view.frame = bounds }
  }
}
