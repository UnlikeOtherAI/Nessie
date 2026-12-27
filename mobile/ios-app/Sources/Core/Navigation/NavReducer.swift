import Foundation

/// Pure-Swift 1:1 port of `mobile/src/core/navigation/reducer.ts`.
public enum NavReducer {
  public static let maxEntries = 40

  public static func reduce(_ state: NavState, action: NavAction) -> NavState {
    switch action {
    case .reset(let generation, let tabs, let snapshot):
      return reset(state, generation: generation, tabs: tabs, snapshot: snapshot)
    case .tabs(let tabs):
      return setTabs(state, tabs: tabs)
    case .layout(let layout):
      return relayout(state, layout: layout)
    case .open(let address, let intent):
      return open(state, address: address, intent: intent)
    case .link(let address):
      guard let target = ScreenBarRoutes.resolve(address, layout: state.layout), !state.tabs.isEmpty else {
        return state
      }
      if target.presenter == .sheet { return open(state, address: address, intent: .sheet) }
      var bare = state; bare.sheet = nil
      return openRoot(bare, target: target) ?? link(state, target: target)
    case .revisit(let address):
      guard let target = ScreenBarRoutes.resolve(address, layout: state.layout), !state.tabs.isEmpty else {
        return state
      }
      return revisit(state, target: target)
    case .back:
      return back(state)
    case .popped(let key):
      let stack = state.stack()
      guard let idx = stack.firstIndex(where: { $0.key == key }), idx < stack.count - 1 else { return state }
      return withStack(state, tab: state.selected, stack: Array(stack.prefix(idx + 1)))
    case .closeSheet(let key):
      guard state.sheet?.key == key else { return state }
      var next = state; next.sheet = nil; return next
    case .missing(let key):
      return markMissing(state, key: key)
    case .select(let tab):
      return select(state, tab: tab)
    }
  }

  public static func place(of state: NavState) -> NavEntry? {
    state.stack().last(where: { !SurfaceRegistry.shared.belongsToOrigin($0.address) }) ?? state.top
  }

  public static func tabOwning(_ tabs: [TabDef], address: String) -> String? {
    if let shortcut = tabs.first(where: { $0.key.hasPrefix("project:") && under(address, root: $0.path) }) {
      return shortcut.key
    }
    let root = sectionRoot(address)
    return tabs.first(where: { $0.path == root })?.key
  }

  public static func snapshot(of state: NavState) -> NavSnapshot {
    var stacks: [String: [String]] = [:]
    for tab in state.tabs {
      stacks[tab.key] = state.stack(for: tab.key).filter { !$0.missing }.map(\.address)
    }
    return NavSnapshot(version: 1, selected: state.selected, stacks: stacks)
  }

  private static func nextEntry(_ nextKey: inout Int, resolved: ResolvedAddress, tab: String) -> NavEntry {
    let key = "visit-\(nextKey)"
    nextKey += 1
    return NavEntry(
      key: key, tab: tab, address: resolved.address, presenter: resolved.presenter, missing: resolved.missing
    )
  }

  private static func rootOf(_ tab: TabDef, layout: CoreLayout) -> ResolvedAddress {
    ScreenBarRoutes.resolve(tab.path, layout: layout.layoutFor(tab: tab.key))
      ?? ResolvedAddress(address: tab.path, presenter: .page, missing: true)
  }

  private static func under(_ address: String, root: String) -> Bool {
    let path = ScreenBarRoutes.normalizePathname(address)
    return path == root || path.hasPrefix(root + "/")
  }

  private static func sectionRoot(_ address: String) -> String {
    ScreenBarRoutes.normalizePathname(address) == "/alerts"
      ? "/channels"
      : SurfaceRegistry.shared.rootPath(for: address)
  }

  private static func isOtherSection(_ path: String, tab: TabDef) -> Bool {
    path != "/settings" && path != tab.path && SurfaceRegistry.shared.rootPath(for: path) == path
  }

  private static func sharesFloor(_ root: ResolvedAddress?, _ next: ResolvedAddress?) -> Bool {
    guard let root, let next else { return false }
    let first = SurfaceRegistry.shared.screen(for: root.address, split: true)
    let second = SurfaceRegistry.shared.screen(for: next.address, split: true)
    return first != nil && second != nil && first?.section == second?.section && first?.depth == second?.depth
  }

  private static func chainTo(tab: TabDef, target: ResolvedAddress, layout: CoreLayout) -> [ResolvedAddress] {
    let root = rootOf(tab, layout: layout)
    let shortcut = tab.key.hasPrefix("project:")
    let parents: [ResolvedAddress] = SurfaceRegistry.shared
      .seedChain(for: target.address, split: layout.besideList)
      .reversed()
      .filter { !isOtherSection($0, tab: tab) && (!shortcut || under($0, root: tab.path)) }
      .compactMap { path in
        guard let parent = ScreenBarRoutes.resolve(path, layout: layout), !parent.missing, parent.presenter != .sheet
        else { return nil }
        return parent
      }
    var chain = [root]
    for step in parents + [target] {
      let stepPath = ScreenBarRoutes.normalizePathname(step.address)
      let lastPath = ScreenBarRoutes.normalizePathname(chain.last?.address ?? "")
      if stepPath == lastPath {
        _ = chain.popLast()
      }
      chain.append(step)
    }
    if layout.besideIn(tab: tab.key), chain.count >= 2, sharesFloor(chain[0], chain[1]) {
      return Array(chain.dropFirst())
    }
    return chain
  }

  private static func visited(
    stack: [NavEntry], chain: [ResolvedAddress], tab: String, nextKey: inout Int
  ) -> [NavEntry] {
    var same = true
    return chain.enumerated().map { idx, step in
      let open = idx < stack.count ? stack[idx] : nil
      same = same && open?.address == step.address
      if same, let open { return open }
      return nextEntry(&nextKey, resolved: step, tab: tab)
    }
  }

  private static func trimmed(_ stack: [NavEntry]) -> [NavEntry] {
    guard stack.count > maxEntries, let first = stack.first else { return stack }
    return [first] + stack.suffix(maxEntries - 1)
  }

  private static func withStack(_ state: NavState, tab: String, stack: [NavEntry], nextKey: Int? = nil) -> NavState {
    var next = state
    next.stacks[tab] = trimmed(stack)
    if let nextKey { next.nextKey = nextKey }
    return next
  }

  private static func homeKey(_ tabs: [TabDef]) -> String {
    tabs.first(where: { $0.key == "channels" || $0.key == "family-home" })?.key ?? tabs.first?.key ?? ""
  }

  private static func setTabs(_ state: NavState, tabs: [TabDef]) -> NavState {
    var key = state.nextKey
    var stacks: [String: [NavEntry]] = [:]
    for tab in tabs {
      if let kept = state.stacks[tab.key], !kept.isEmpty {
        stacks[tab.key] = kept
      } else {
        stacks[tab.key] = [nextEntry(&key, resolved: rootOf(tab, layout: state.layout), tab: tab.key)]
      }
    }
    let selected = tabs.contains(where: { $0.key == state.selected }) ? state.selected : homeKey(tabs)
    return NavState(
      generation: state.generation, layout: state.layout, tabs: tabs, selected: selected,
      stacks: stacks, sheet: state.sheet, nextKey: key
    )
  }

  private static func reset(
    _ state: NavState, generation: String, tabs: [TabDef], snapshot: NavSnapshot?
  ) -> NavState {
    let base = NavState(
      generation: generation, layout: state.layout, tabs: [], selected: "",
      stacks: [:], sheet: nil, nextKey: state.nextKey
    )
    let fresh = setTabs(base, tabs: tabs)
    guard let snapshot, snapshot.version == 1 else { return fresh }
    var key = fresh.nextKey
    var stacks = fresh.stacks
    for tab in tabs {
      let saved: [ResolvedAddress] = (snapshot.stacks[tab.key] ?? []).compactMap { addr in
        guard let step = ScreenBarRoutes.resolve(addr, layout: state.layout), !step.missing, step.presenter != .sheet
        else { return nil }
        return step
      }
      guard !saved.isEmpty else { continue }
      let root = rootOf(tab, layout: state.layout)
      let firstPath = ScreenBarRoutes.normalizePathname(saved[0].address)
      let rootPath = ScreenBarRoutes.normalizePathname(root.address)
      let rooted = firstPath == rootPath
        || (state.layout.besideIn(tab: tab.key) && sharesFloor(root, saved[0]))
      let chain = rooted ? saved : [root] + saved
      stacks[tab.key] = trimmed(chain.map { nextEntry(&key, resolved: $0, tab: tab.key) })
    }
    let selected = tabs.contains(where: { $0.key == snapshot.selected }) ? snapshot.selected : fresh.selected
    return NavState(
      generation: generation, layout: state.layout, tabs: tabs, selected: selected,
      stacks: stacks, sheet: nil, nextKey: key
    )
  }

}

extension NavReducer {
  private static func openRoot(_ state: NavState, target: ResolvedAddress, tabs: [TabDef]? = nil) -> NavState? {
    let pool = tabs ?? state.tabs
    let targetPath = ScreenBarRoutes.normalizePathname(target.address)
    guard let tab = pool.first(where: {
      ScreenBarRoutes.normalizePathname(rootOf($0, layout: state.layout).address) == targetPath
    }) else { return nil }
    let root = state.stack(for: tab.key).first
    if root?.address == target.address, let root {
      var next = withStack(state, tab: tab.key, stack: [root])
      next.selected = tab.key
      return next
    }
    var key = state.nextKey
    var next = withStack(state, tab: tab.key, stack: [nextEntry(&key, resolved: target, tab: tab.key)], nextKey: key)
    next.selected = tab.key
    return next
  }

  private static func replaceTop(_ state: NavState, target: ResolvedAddress) -> NavState {
    let stack = state.stack()
    guard let top = stack.last, top.address != target.address else { return state }
    if ScreenBarRoutes.normalizePathname(top.address) == ScreenBarRoutes.normalizePathname(target.address),
       top.presenter == target.presenter {
      return withStack(state, tab: state.selected, stack: Array(stack.dropLast()) + [top.replacing(resolved: target)])
    }
    var key = state.nextKey
    return withStack(
      state, tab: state.selected,
      stack: Array(stack.dropLast()) + [nextEntry(&key, resolved: target, tab: state.selected)], nextKey: key
    )
  }

  private static func stepAside(_ state: NavState, target: ResolvedAddress) -> NavState {
    let stack = state.stack()
    if let top = stack.last,
       ScreenBarRoutes.normalizePathname(top.address) == ScreenBarRoutes.normalizePathname(target.address) {
      return replaceTop(state, target: target)
    }
    let beneath = stack.count > 1 ? withStack(state, tab: state.selected, stack: Array(stack.dropLast())) : state
    if stack.count >= 2, stack[stack.count - 2].address == target.address { return beneath }
    let sections = state.tabs.filter { !$0.key.hasPrefix("project:") }
    return openRoot(beneath, target: target, tabs: sections) ?? replaceTop(state, target: target)
  }

  private static func push(_ state: NavState, target: ResolvedAddress) -> NavState {
    let stack = state.stack()
    guard let top = stack.last, top.address != target.address else { return state }
    if stack.count >= 2, stack[stack.count - 2].address == target.address {
      return withStack(state, tab: state.selected, stack: Array(stack.dropLast()))
    }
    if ScreenBarRoutes.replacesEntry(current: top.address, target: target.address, layout: state.layout) {
      return replaceTop(state, target: target)
    }
    var beneath = stack
    if state.layout.besideIn(tab: state.selected),
       !SurfaceRegistry.shared.belongsToOrigin(target.address),
       let nextScreen = SurfaceRegistry.shared.screen(for: target.address, split: state.layout.besideList) {
      while let last = beneath.last,
            let lastScreen = SurfaceRegistry.shared.screen(for: last.address, split: state.layout.besideList),
            lastScreen.section == nextScreen.section, lastScreen.depth >= nextScreen.depth {
        beneath.removeLast()
      }
    }
    var key = state.nextKey
    return withStack(
      state, tab: state.selected,
      stack: beneath + [nextEntry(&key, resolved: target, tab: state.selected)], nextKey: key
    )
  }

  private static func link(_ state: NavState, target: ResolvedAddress) -> NavState {
    let owner = tabOwning(state.tabs, address: target.address) ?? homeKey(state.tabs)
    guard let tab = state.tabs.first(where: { $0.key == owner }) else { return state }
    if state.stack(for: tab.key).last?.address == target.address {
      var next = state; next.selected = tab.key; next.sheet = nil; return next
    }
    var key = state.nextKey
    let stack = visited(
      stack: state.stack(for: tab.key), chain: chainTo(tab: tab, target: target, layout: state.layout),
      tab: tab.key, nextKey: &key
    )
    var next = withStack(state, tab: tab.key, stack: stack, nextKey: key)
    next.selected = tab.key
    next.sheet = nil
    return next
  }

  private static func open(_ state: NavState, address: String, intent: OpenIntent) -> NavState {
    guard let target = ScreenBarRoutes.resolve(address, layout: state.layout), !state.tabs.isEmpty else {
      return state
    }
    if target.presenter == .sheet || intent == .sheet {
      if state.sheet?.address == target.address { return state }
      var key = state.nextKey
      var next = state
      next.sheet = nextEntry(&key, resolved: target, tab: state.selected)
      next.nextKey = key
      return next
    }
    var bare = state; bare.sheet = nil
    if intent == .tab { return openRoot(bare, target: target) ?? link(bare, target: target) }
    if intent == .replace { return stepAside(bare, target: target) }
    let sections = bare.tabs.filter { !$0.key.hasPrefix("project:") }
    let isSelf = bare.top.map {
      ScreenBarRoutes.normalizePathname($0.address) == ScreenBarRoutes.normalizePathname(target.address)
    } ?? false
    return (isSelf ? nil : openRoot(bare, target: target, tabs: sections)) ?? push(bare, target: target)
  }

  private static func relayout(_ state: NavState, layout: CoreLayout) -> NavState {
    guard layout != state.layout else { return state }
    var key = state.nextKey
    var stacks: [String: [NavEntry]] = [:]
    for tab in state.tabs {
      let root = rootOf(tab, layout: layout)
      let wasRoot = ScreenBarRoutes.normalizePathname(rootOf(tab, layout: state.layout).address)
      let entries = state.stack(for: tab.key).map { entry -> NavEntry in
        guard let next = ScreenBarRoutes.resolve(entry.address, layout: layout), next.presenter != .sheet else {
          return entry
        }
        return entry.replacing(resolved: next)
      }
      if layout.besideIn(tab: tab.key) {
        if entries.count >= 2,
           sharesFloor(
             ResolvedAddress(address: entries[0].address, presenter: entries[0].presenter, missing: entries[0].missing),
             ResolvedAddress(address: entries[1].address, presenter: entries[1].presenter, missing: entries[1].missing)
           ) {
          stacks[tab.key] = Array(entries.dropFirst())
        } else {
          stacks[tab.key] = entries
        }
      } else {
        let firstPath = entries.first.map { ScreenBarRoutes.normalizePathname($0.address) } ?? ""
        let rooted = firstPath == ScreenBarRoutes.normalizePathname(root.address)
        let untouched = entries.count == 1 && firstPath == wasRoot
        let tail = untouched ? [] : entries
        stacks[tab.key] = rooted ? entries : [nextEntry(&key, resolved: root, tab: tab.key)] + tail
      }
    }
    return NavState(
      generation: state.generation, layout: layout, tabs: state.tabs, selected: state.selected,
      stacks: stacks, sheet: state.sheet, nextKey: key
    )
  }

  private static func back(_ state: NavState) -> NavState {
    if state.sheet != nil { var next = state; next.sheet = nil; return next }
    let stack = state.stack()
    if stack.count > 1 { return withStack(state, tab: state.selected, stack: Array(stack.dropLast())) }
    let home = homeKey(state.tabs)
    if !home.isEmpty && state.selected != home {
      var next = state; next.selected = home; return next
    }
    return state
  }

  private static func markMissing(_ state: NavState, key: String) -> NavState {
    if let sheet = state.sheet, sheet.key == key {
      var nextKey = state.nextKey
      let missingResolved = ResolvedAddress(address: sheet.address, presenter: .page, missing: true)
      let entry = nextEntry(&nextKey, resolved: missingResolved, tab: state.selected)
      var next = withStack(state, tab: state.selected, stack: state.stack() + [entry], nextKey: nextKey)
      next.sheet = nil
      return next
    }
    for tab in state.tabs {
      let stack = state.stack(for: tab.key)
      if stack.contains(where: { $0.key == key && !$0.missing }) {
        return withStack(state, tab: tab.key, stack: stack.map { $0.key == key ? $0.markedMissing() : $0 })
      }
    }
    return state
  }

  private static func revisit(_ state: NavState, target: ResolvedAddress) -> NavState {
    let tabOrder = [state.selected] + state.tabs.map(\.key).filter { $0 != state.selected }
    for tab in tabOrder {
      let stack = state.stack(for: tab)
      if let idx = stack.firstIndex(where: { $0.address == target.address }) {
        var next = withStack(state, tab: tab, stack: Array(stack.prefix(idx + 1)))
        next.selected = tab
        next.sheet = nil
        return next
      }
    }
    var bare = state; bare.sheet = nil
    return openRoot(bare, target: target) ?? link(state, target: target)
  }

  private static func select(_ state: NavState, tab: String) -> NavState {
    guard state.tabs.contains(where: { $0.key == tab }) else { return state }
    if tab != state.selected {
      var next = state; next.selected = tab; next.sheet = nil; return next
    }
    var bare = state; bare.sheet = nil
    let stack = bare.stack()
    return stack.count > 1 ? withStack(bare, tab: bare.selected, stack: [stack[0]]) : bare
  }
}
