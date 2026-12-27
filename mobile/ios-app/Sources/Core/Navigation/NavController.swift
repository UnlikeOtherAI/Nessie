import Foundation

/// Cross-section Back/Forward and recent channel ledger for iPad columns.
public struct NavHistory: Equatable, Sendable {
  public static let maxPlaces = 40
  public static let maxRecent = 8

  public enum Arrival { case push, replace, returning }

  public var entries: [String] = []
  public var index = -1
  public var recent: [String] = []

  public var canBack: Bool { index > 0 }
  public var canForward: Bool { index >= 0 && index < entries.count - 1 }

  public mutating func record(address: String, arrival: Arrival) {
    if index >= 0 && index < entries.count && entries[index] == address {
      recordRecent(address)
      return
    }
    if arrival == .returning, index > 0, entries[index - 1] == address {
      index -= 1
    } else if arrival == .replace, index >= 0, index < entries.count {
      entries[index] = address
    } else {
      let prefix = index >= 0 ? Array(entries.prefix(index + 1)) : []
      var next = prefix + [address]
      if next.count > Self.maxPlaces { next = Array(next.suffix(Self.maxPlaces)) }
      entries = next
      index = entries.count - 1
    }
    recordRecent(address)
  }

  private mutating func recordRecent(_ address: String) {
    let parts = ScreenBarRoutes.normalizePathname(address).split(separator: "/").map(String.init)
    guard parts.count >= 2, parts[0] == "channels", ScreenBarRoutes.isUUID(parts[1]) else { return }
    let channel = parts[1]
    if recent.first == channel { return }
    recent = Array(([channel] + recent.filter { $0 != channel }).prefix(Self.maxRecent))
  }
}

/// Authority on which screens are open: applies section gating, preserves one-time instructions
/// outside saved history, and tracks cross-section history + recent conversations.
@MainActor
public final class NavController {
  public struct HoldState: Equatable {
    public let owner: String
    public let access: String
  }

  public static let holdScreenKey = "screen-hold"
  public static let holdAddress = "/billing-hold"

  public private(set) var state: NavState
  public private(set) var sections: SectionsConfig?
  public private(set) var history = NavHistory()
  public private(set) var hold: HoldState?

  public var onChange: (() -> Void)?
  public var onEnterAddress: ((String) -> Bool)?
  public var onRefused: (() -> Void)?
  public var onRequestManagesPeople: (() async -> Bool?)?
  public var heldAccessProvider: (() -> String?)?

  private let variant: AppConfig.Variant
  private let copy: CopyStore
  private let persistence: AppPersistence
  private var session: SignedInSession?
  private var facts = NavigationFacts()
  private var waitingLink: String?
  private var intents: [String: String] = [:]

  public init(variant: AppConfig.Variant, layout: CoreLayout, copy: CopyStore, persistence: AppPersistence) {
    self.variant = variant
    self.copy = copy
    self.persistence = persistence
    self.state = NavState.empty(layout: layout)
  }

  public func begin(session nextSession: SignedInSession, saved: SavedNavigation?) {
    let renewed = session?.generation == nextSession.generation
    session = nextSession
    if !renewed {
      facts = NavigationFacts()
      intents.removeAll()
      history = NavHistory()
      if let saved, saved.scope == nextSession.scope, let recent = saved.recent {
        history.recent = recent
      }
    }
    let resolvedSections = NavSections.build(variant: variant, me: nextSession.me, copy: copy, facts: facts)
    sections = resolvedSections
    if renewed {
      _ = apply(.tabs(resolvedSections.tabs))
      return
    }
    let allowedSnapshot: NavSnapshot?
    if let saved, saved.scope == nextSession.scope {
      var filtered: [String: [String]] = [:]
      for (tab, stack) in saved.snapshot.stacks {
        filtered[tab] = stack.filter { resolvedSections.landing($0) == $0 }
      }
      allowedSnapshot = NavSnapshot(version: 1, selected: saved.snapshot.selected, stacks: filtered)
    } else {
      allowedSnapshot = nil
    }
    _ = apply(.reset(generation: nextSession.generation, tabs: resolvedSections.tabs, snapshot: allowedSnapshot))
    if let waiting = waitingLink {
      waitingLink = nil
      link(waiting)
    }
  }

  public func end() {
    session = nil
    sections = nil
    facts = NavigationFacts()
    intents.removeAll()
    history = NavHistory()
    hold = nil
    var empty = NavState.empty(layout: state.layout)
    empty.nextKey = state.nextKey
    _ = commit(empty, arrival: .push)
  }

  public func learn(generation: String, update: (inout NavigationFacts) -> Void) {
    guard let session, session.generation == generation else { return }
    update(&facts)
    let next = NavSections.build(variant: variant, me: session.me, copy: copy, facts: facts)
    sections = next
    _ = apply(.tabs(next.tabs))
  }

  public func refreshLocale() {
    guard let session else { return }
    let next = NavSections.build(variant: variant, me: session.me, copy: copy, facts: facts)
    sections = next
    _ = apply(.tabs(next.tabs))
  }

  public func setLayout(_ layout: CoreLayout) {
    _ = apply(.layout(layout))
  }

  public func open(_ address: String, intent: OpenIntent = .push) {
    if onEnterAddress?(address) == true { return }
    travel(address) { .open(address: $0, intent: intent) }
  }

  public func link(_ address: String) {
    if onEnterAddress?(address) == true { return }
    guard session != nil else {
      waitingLink = address
      return
    }
    travel(address) { .link(address: $0) }
  }

  @discardableResult
  public func back() -> Bool { apply(.back) }
  public func select(_ tab: String) { _ = apply(.select(tab: tab)) }
  public func popped(_ key: String) { _ = apply(.popped(key: key)) }
  public func closeSheet(_ key: String) { _ = apply(.closeSheet(key: key)) }
  public func markMissing(_ key: String) { _ = apply(.missing(key: key)) }

  public func travelHistory(step: Int) {
    let targetIndex = history.index + step
    guard targetIndex >= 0, targetIndex < history.entries.count, let sections else { return }
    let address = history.entries[targetIndex]
    history.index = targetIndex
    if !apply(.revisit(address: sections.landing(address))) {
      onChange?()
    }
  }

  public func intent(of key: String) -> String? { intents[key] }

  public func takeIntent(of key: String) -> String? {
    intents.removeValue(forKey: key)
  }

  public func holdNeeds() -> [(key: String, path: String)] {
    guard heldAccessProvider?() != nil else { return [] }
    let topPath = ScreenBarRoutes.normalizePathname(state.top?.address ?? "/")
    if topPath == "/admin/billing" || topPath.hasPrefix("/admin/billing/") { return [] }
    return [(Self.holdScreenKey, Self.holdAddress)]
  }

  public func updateHold(ownerForKey: (String) -> String?) {
    let access = heldAccessProvider?()
    let needsHold = !holdNeeds().isEmpty
    let owner = needsHold ? ownerForKey(Self.holdScreenKey) : nil
    let next: HoldState? = (access != nil && owner != nil) ? HoldState(owner: owner ?? "", access: access ?? "") : nil
    if next != hold { hold = next }
  }

  private func travel(_ address: String, makeAction: @escaping (String) -> NavAction) {
    guard let sections, let asked = ScreenBarRoutes.canonicalAddress(address, layout: state.layout) else { return }
    if sections.denies(asked) {
      if ScreenBarRoutes.normalizePathname(asked) == ScreenBarRoutes.peoplePage,
         let askPeople = onRequestManagesPeople {
        let generation = session?.generation
        Task { [weak self] in
          let allowed = await askPeople()
          guard let self, let generation, self.session?.generation == generation else { return }
          if allowed == true {
            self.learn(generation: generation) { $0.managesPeople = true }
            self.travel(address, makeAction: makeAction)
          } else if allowed == false {
            self.onRefused?()
          }
        }
      } else {
        onRefused?()
      }
      return
    }
    let whole = sections.landing(asked)
    let shown = ScreenBarRoutes.resolve(whole, layout: state.layout)?.address ?? ScreenBarRoutes.publicAddress(whole)
    let before = state.nextKey
    _ = apply(makeAction(whole))
    guard let visit = state.activeVisit else { return }
    if ScreenBarRoutes.publicAddress(whole) == whole {
      if visit.address == shown, intents.removeValue(forKey: visit.key) != nil { onChange?() }
      return
    }
    if state.nextKey > before || visit.address == shown {
      intents[visit.key] = whole
      onChange?()
    }
  }

  @discardableResult
  private func apply(_ action: NavAction) -> Bool {
    let arrival: NavHistory.Arrival
    switch action {
    case .back, .popped, .closeSheet: arrival = .returning
    case .tabs, .layout: arrival = .replace
    case .open(_, let intent) where intent == .replace: arrival = .replace
    default: arrival = .push
    }
    return commit(NavReducer.reduce(state, action: action), arrival: arrival)
  }

  private func commit(_ next: NavState, arrival: NavHistory.Arrival) -> Bool {
    guard next != state else { return false }
    let previousKey = state.top?.key
    state = next
    forgetShownIntents()
    if session != nil, let top = state.top, !top.missing {
      let addr = ScreenBarRoutes.publicAddress(top.address)
      if !(state.layout.besideList && ScreenBarRoutes.normalizePathname(addr) == "/channels") {
        history.record(address: addr, arrival: top.key == previousKey ? .replace : arrival)
      }
    }
    onChange?()
    if let session {
      let saved = SavedNavigation(
        scope: session.scope,
        snapshot: NavReducer.snapshot(of: state),
        recent: history.recent.isEmpty ? nil : history.recent
      )
      persistence.saveNavigation(saved)
    }
    return true
  }

  private func forgetShownIntents() {
    let keepTop = state.top?.key
    let keepSheet = state.sheet?.key
    intents = intents.filter { $0.key == keepTop || $0.key == keepSheet }
  }
}
