import Foundation
import NessieChat

/// Protocol implemented by each section menu data source (`/comms`, `/dev`, `/admin`, `/settings`).
@MainActor
public protocol MenuSource {
  var slot: MenuSlot { get }
  func read(http: SessionHTTPClient, input: MenuBuildInput, previous: Any?) async throws -> Any
  func draw(data: Any?, input: MenuBuildInput) -> MenuColumnModel
  func act(command: String, data: Any?, input: MenuBuildInput, http: SessionHTTPClient) async -> MenuRefusal?
}

public extension MenuSource {
  func act(command: String, data: Any?, input: MenuBuildInput, http: SessionHTTPClient) async -> MenuRefusal? { nil }
}

@MainActor
public struct MenuBuildInput {
  public let me: MeResponse
  public let copy: CopyStore
  public let besideList: Bool
  public let current: String?
  public let mailboxOrder: [String]
  public let isExpanded: (_ group: String, _ startsOpen: Bool) -> Bool
}

/// Manages visible section lists: 30s foreground refresh, fold state persistence, mailbox reordering,
/// and memory trimming on background without clearing the visible drawn menu.
@MainActor
public final class MenuController {
  public struct Scene {
    public let session: SignedInSession
    public let besideList: Bool
    public let current: String?
  }

  private struct ListState {
    var data: Any?
    var hasRead = false
    var failed = false
    var reading = false
    var readAgain = false
    var writing = false
    var revision = 0
    var encoded = ""
    var model: MenuColumnModel?
    var refused: MenuRefusal?
  }

  public var onChange: (() -> Void)?
  public var onOpenAddress: ((String) -> Void)?

  private let config: AppConfig
  private let copy: CopyStore
  private let persistence: AppPersistence
  private let http: SessionHTTPClient
  private let sources: [MenuSlot: any MenuSource]
  private var lists: [MenuSlot: ListState] = [:]
  private var scene: Scene?
  private var visible: [MenuSlot] = []
  private var foreground = true
  private var refreshTask: Task<Void, Never>?

  public init(
    config: AppConfig, copy: CopyStore, persistence: AppPersistence, http: SessionHTTPClient,
    sources: [any MenuSource]
  ) {
    self.config = config
    self.copy = copy
    self.persistence = persistence
    self.http = http
    self.sources = Dictionary(uniqueKeysWithValues: sources.map { ($0.slot, $0) })
  }

  public func show(scene nextScene: Scene, visible nextVisible: [MenuSlot]) {
    if let existing = scene, existing.session.generation != nextScene.session.generation {
      lists.removeAll()
    }
    let arrived = nextVisible.filter { !visible.contains($0) || lists[$0] == nil }
    scene = nextScene
    visible = nextVisible
    for root in nextVisible { _ = draw(root) }
    for root in arrived { Task { [weak self] in await self?.read(root) } }
    scheduleRefresh()
  }

  public func setForeground(_ isFront: Bool) {
    guard isFront != foreground else { return }
    foreground = isFront
    if isFront { refreshVisible() }
    scheduleRefresh()
  }

  public func trimMemory(background: Bool) {
    let keep = Set(visible)
    for root in Array(lists.keys) {
      if !keep.contains(root) {
        lists.removeValue(forKey: root)
      } else if background {
        lists[root]?.data = nil
      }
    }
  }

  public func refreshVisible() {
    for root in visible { Task { [weak self] in await self?.read(root) } }
  }

  public func end() {
    scene = nil
    visible = []
    lists.removeAll()
    scheduleRefresh()
  }

  public func drawn(_ root: MenuSlot) -> DrawnMenu? {
    guard let list = lists[root], let model = list.model else { return nil }
    return DrawnMenu(root: root, revision: list.revision, model: model)
  }

  public func press(root: MenuSlot, command: String, value: String = "") {
    if value == MenuWire.moveUp || value == MenuWire.moveDown {
      moveMailbox(root: root, id: command, step: value == MenuWire.moveUp ? -1 : 1)
      return
    }
    if lists[root]?.refused != nil {
      lists[root]?.refused = nil
      if draw(root) { onChange?() }
    }
    if command == MenuWire.retryCommand {
      Task { [weak self] in await self?.read(root) }
    } else if command.hasPrefix("open:") {
      onOpenAddress?(String(command.dropFirst(5)))
    } else if command.hasPrefix("fold:") {
      let groupID = String(command.dropFirst(5))
      guard let entry = lists[root]?.model?.entries.first(where: { $0.id == groupID }) else { return }
      persistence.setFoldExpanded(menu: root.id, group: groupID, expanded: entry.expanded != true)
      if draw(root) { onChange?() }
      if root == .comms && groupID == "records" && entry.expanded != true {
        Task { [weak self] in await self?.read(root) }
      }
    } else if command.hasPrefix("act:") {
      let payload = String(command.dropFirst(4))
      Task { [weak self] in await self?.performAction(root: root, payload: payload) }
    }
  }

  private func performAction(root: MenuSlot, payload: String) async {
    guard let scene, let source = sources[root], var list = lists[root], !list.writing else { return }
    list.writing = true
    lists[root] = list
    let generation = scene.session.generation
    let refusal = await source.act(
      command: payload, data: list.data, input: makeInput(scene: scene, root: root), http: http
    )
    guard self.scene?.session.generation == generation else { return }
    lists[root]?.writing = false
    lists[root]?.refused = refusal
    if draw(root) { onChange?() }
    await read(root)
  }

  private func moveMailbox(root: MenuSlot, id: String, step: Int) {
    guard let scene, let entries = lists[root]?.model?.entries else { return }
    var ids = entries.filter { $0.reorder != nil }.map(\.id)
    guard let from = ids.firstIndex(of: id) else { return }
    let to = from + step
    guard to >= 0 && to < ids.count else { return }
    let moved = ids.remove(at: from)
    ids.insert(moved, at: to)
    let me = scene.session.me
    NessieChatHost.saveMailboxOrder(
      origin: config.apiOrigin, user: me.userID, organization: me.organizationID, team: me.teamID, ids: ids
    )
    if draw(root) { onChange?() }
  }

  private func scheduleRefresh() {
    refreshTask?.cancel()
    refreshTask = nil
    guard foreground, !visible.isEmpty else { return }
    refreshTask = Task { [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(30))
        guard let self, !Task.isCancelled, self.foreground, !self.visible.isEmpty else { break }
        self.refreshVisible()
      }
    }
  }

  private func read(_ root: MenuSlot) async {
    guard let scene, let source = sources[root] else { return }
    let generation = scene.session.generation
    var list = lists[root] ?? ListState()
    if list.reading {
      list.readAgain = true
      lists[root] = list
      return
    }
    list.reading = true
    lists[root] = list
    do {
      let fresh = try await source.read(http: http, input: makeInput(scene: scene, root: root), previous: list.data)
      guard self.scene?.session.generation == generation else { return }
      lists[root]?.data = fresh
      lists[root]?.hasRead = true
      lists[root]?.failed = false
    } catch {
      guard self.scene?.session.generation == generation else { return }
      lists[root]?.failed = true
    }
    lists[root]?.reading = false
    if draw(root) { onChange?() }
    if lists[root]?.readAgain == true {
      lists[root]?.readAgain = false
      if visible.contains(root) { await read(root) }
    }
  }

  private func makeInput(scene: Scene, root: MenuSlot) -> MenuBuildInput {
    let me = scene.session.me
    let order = NessieChatHost.mailboxOrder(
      origin: config.apiOrigin, user: me.userID, organization: me.organizationID, team: me.teamID
    )
    return MenuBuildInput(
      me: me,
      copy: copy,
      besideList: scene.besideList,
      current: scene.besideList ? scene.current : nil,
      mailboxOrder: order,
      isExpanded: { [persistence] group, startsOpen in
        persistence.isFoldExpanded(menu: root.id, group: group, startsOpen: startsOpen)
      }
    )
  }

  private func draw(_ root: MenuSlot) -> Bool {
    guard let scene, let source = sources[root] else { return false }
    var list = lists[root] ?? ListState()
    if !foreground && list.data == nil && list.model != nil { return false }
    var column = source.draw(data: list.hasRead ? list.data : nil, input: makeInput(scene: scene, root: root))
    if let refusal = list.refused {
      let cmdID = refusal.address.map(MenuWire.openCommand) ?? MenuWire.retryCommand
      let cmd = MenuCommandModel(
        id: cmdID, label: "\(refusal.title) \(refusal.body)", role: "select", disabled: false
      )
      let errEntry = MenuEntryModel(
        id: "refused", kind: "error", depth: 0, title: refusal.title, hint: refusal.body, commands: [cmd]
      )
      column = MenuColumnModel(id: column.id, label: column.label, entries: [errEntry] + column.entries)
    } else if list.failed && !list.hasRead {
      let title = copy.nav("list.failed")
      let retry = copy.nav("list.retry")
      let cmd = MenuCommandModel(
        id: MenuWire.retryCommand, label: "\(title) \(retry)", role: "select", disabled: false
      )
      let errEntry = MenuEntryModel(
        id: "failed", kind: "error", depth: 0, title: title, hint: retry, commands: [cmd]
      )
      column = MenuColumnModel(id: column.id, label: column.label, entries: column.entries + [errEntry])
    }
    let encoded = JSONStringify.encode(column)
    guard encoded != list.encoded else {
      lists[root] = list
      return false
    }
    list.encoded = encoded
    list.model = column
    list.revision += 1
    lists[root] = list
    return true
  }
}
