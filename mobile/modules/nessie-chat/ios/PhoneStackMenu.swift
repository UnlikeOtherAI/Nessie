import SwiftUI
import UIKit

/// A section's list, drawn natively. The page publishes its rows and hears what is pressed; until it
/// does, and while it is elsewhere, the list keeps the rows it last had. Its bar is the page's own
/// descriptor for that list.
final class MenuScreenController: UIHostingController<AnyView> {
  typealias Command = (_ owner: String, _ revision: Int, _ id: String, _ value: String) -> Void

  /// How long rows that are already up wait for a list that is still loading.
  private static let loadingGrace: TimeInterval = 1.5
  /// The same for a list that lacks some of them: a page often publishes the rest a moment later.
  private static let completingGrace: TimeInterval = 0.4
  /// How long a press on kept rows waits for the page's own.
  private static let pressPatience: TimeInterval = 15

  let state = MenuColumnState()
  var layerKey: String?
  var bar: StackBar?
  var barIsRoot = false
  private(set) var menuID: String?
  /// The page's publisher of this list. Without one the rows are kept from before.
  var menuOwner: String?
  var routeKey: String
  var address: String
  /// Opens the address a row leads to while nobody on the page is there to take the press.
  var open: ((String) -> Void)?
  /// The row the person pressed last: the name of the screen it opens, before that screen says so.
  private(set) var pressedTitle: String?
  private let palette: ChatPalette
  private let command: Command
  private let topBackdrop = StackTopBackdrop()
  private var arriving: Arriving?
  private var waitingPress: WaitingPress?

  /// A newer list that is still loading, held back for a moment.
  private struct Arriving {
    let snapshot: MenuColumnSnapshot
    let since: Date
    let work: DispatchWorkItem
  }

  /// A press on kept rows that only the page can carry out.
  private struct WaitingPress {
    let id: String
    let rows: MenuColumn
    let since: Date
  }

  /// True when the rows on screen are the ones the page is listening for.
  private var live: Bool { menuOwner != nil && state.snapshot?.owner == menuOwner }

  init(routeKey: String, address: String, palette: ChatPalette, command: @escaping Command) {
    self.routeKey = routeKey
    self.address = address
    self.palette = palette
    self.command = command
    super.init(rootView: AnyView(EmptyView()))
    let list = MenuColumnView(state: state) { [weak self] revision, id, value in
      self?.press(id, value: value, revision: revision)
    }
    rootView = AnyView(LocalizedChatRoot(palette: palette, content: StackMenuSurface(state: state, list: list)))
    navigationItem.backButtonDisplayMode = .minimal
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) { fatalError("init(coder:) is not supported") }

  /// The rows from the person's last visit, on another day or before the page was up.
  func restore(_ model: MenuColumn) {
    guard state.snapshot == nil else { return }
    menuID = model.id
    state.snapshot = MenuColumnSnapshot(revision: 0, model: model, owner: nil)
  }

  func update(owner: String, routeKey: String, revision: Int, model: MenuColumn) {
    menuOwner = owner
    self.routeKey = routeKey
    menuID = model.id
    let next = MenuColumnSnapshot(revision: revision, model: model, owner: owner)
    func isNext(_ other: MenuColumnSnapshot?) -> Bool { other?.owner == owner && other?.revision == revision }
    if isNext(state.snapshot) || isNext(arriving?.snapshot) { return }
    let since = arriving?.snapshot.owner == owner ? arriving?.since ?? Date() : Date()
    arriving?.work.cancel()
    arriving = nil
    // A list that is still being read, could not be, or is not complete says less than the rows already up.
    guard let shown = state.snapshot, shown.owner != owner, !model.isSettled || model.lacksRows(of: shown.model) else {
      state.snapshot = next
      return
    }
    let grace = model.isSettled ? Self.completingGrace : Self.loadingGrace
    let work = DispatchWorkItem { [weak self] in
      self?.arriving = nil
      self?.state.snapshot = next
    }
    arriving = Arriving(snapshot: next, since: since, work: work)
    let left = max(0, grace - Date().timeIntervalSince(since))
    DispatchQueue.main.asyncAfter(deadline: .now() + left, execute: work)
  }

  /// The page no longer listens: a dialog is over it, it went elsewhere, or it is loading again.
  func retire(owner: String? = nil) {
    guard owner == nil || menuOwner == owner else { return }
    menuOwner = nil
    arriving?.work.cancel()
    arriving = nil
  }

  private func press(_ id: String, value: String, revision: Int) {
    guard let rows = state.snapshot?.model else { return }
    if id == "presented" {
      guard live, let owner = menuOwner else { return }
      command(owner, revision, id, value)
      replay(on: rows, owner: owner, revision: revision)
      return
    }
    let entry = rows.entries.first { entry in entry.id == id || entry.commands.contains { $0.id == id } }
    pressedTitle = entry?.title
    if live, let owner = menuOwner {
      command(owner, revision, id, value)
    } else if let address = entry?.address, entry?.commands.first(where: { $0.id == id })?.role == "select" {
      open?(address)
    } else if value.isEmpty {
      waitingPress = WaitingPress(id: id, rows: rows, since: Date())
    }
  }

  /// Opening a group or pressing a row that names no address needs the page: it is done as soon as
  /// the page's own rows are up.
  private func replay(on rows: MenuColumn, owner: String, revision: Int) {
    guard let waiting = waitingPress else { return }
    waitingPress = nil
    guard Date().timeIntervalSince(waiting.since) < Self.pressPatience,
      let id = rows.command(matching: waiting.id, on: waiting.rows) else { return }
    command(owner, revision, id, "")
  }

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

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    NativeChatStatusInk.refresh?()
  }
}

private struct StackMenuSurface: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var state: MenuColumnState
  let list: MenuColumnView

  var body: some View {
    ZStack {
      palette.list.ignoresSafeArea(edges: .bottom)
      if state.snapshot == nil {
        ProgressView().tint(palette.ink).accessibilityLabel(L("Loading"))
      } else {
        list
      }
    }
    .accessibilityIdentifier("nessie.interface.navigation")
  }
}
