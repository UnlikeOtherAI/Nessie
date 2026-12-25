import Foundation

extension ChatValue {
  func changing(_ key: String, to value: ChatValue) -> ChatValue {
    guard case .object(var fields) = self else { return self }
    fields[key] = value
    return .object(fields)
  }
}

/// Where a block goes in an email: the place it is held in and how many blocks of it stay before.
struct NewsletterPlace: Hashable {
  static let root = "root"
  var slot: String
  var index: Int
}

/// The edits made to an email's blocks, by the rules of `packages/schemas/src/newsletter-email-edit.ts`. Each answers
/// nil when the change cannot be made: a block nobody has, or a kind that may not go where it was put.
///
/// A place is named as the canvas names it: "root", or the block that holds it and which of its lists, "a1:blocks".
enum NewsletterTree {
  typealias Blocks = [ChatValue]

  static func id(_ block: ChatValue) -> String { block["props"]["id"].text }

  static func slot(_ block: ChatValue, _ list: String) -> String { id(block) + ":" + list }

  /// The lists a block shows other blocks in, in reading order.
  static func shown(_ block: ChatValue) -> [String] {
    switch block["type"].text {
    case "Section", "Card": return ["blocks"]
    case "Columns":
      switch block["props"]["layout"].text {
      case "quarters": return ["left", "middle", "middleRight", "right"]
      case "thirds": return ["left", "middle", "right"]
      default: return ["left", "right"]
      }
    default: return []
    }
  }

  /// Every list a block has, a column its layout leaves out included.
  private static func held(_ block: ChatValue) -> [String] {
    block["type"].text == "Columns" ? ["left", "middle", "middleRight", "right"] : shown(block)
  }

  /// A Section goes only in the email itself, a column holds single blocks and Cards, a Card single blocks.
  static func holds(_ container: String?, _ type: String) -> Bool {
    guard let container else { return true }
    if type == "Section" { return false }
    if container == "Section" { return true }
    if type == "Columns" { return false }
    return container == "Columns" || type != "Card"
  }

  static func list(_ slot: String, in content: Blocks) -> Blocks? {
    if slot == NewsletterPlace.root { return content }
    for block in content {
      for name in held(block) {
        let inner = block["props"][name].items
        if self.slot(block, name) == slot { return inner }
        if let found = list(slot, in: inner) { return found }
      }
    }
    return nil
  }

  /// The block a place belongs to; nil for the email itself.
  static func holder(of slot: String, in content: Blocks) -> ChatValue? {
    for block in content {
      for name in held(block) {
        if self.slot(block, name) == slot { return block }
        if let found = holder(of: slot, in: block["props"][name].items) { return found }
      }
    }
    return nil
  }

  static func locate(_ id: String, in content: Blocks, slot: String = NewsletterPlace.root) -> NewsletterPlace? {
    if let index = content.firstIndex(where: { self.id($0) == id }) { return NewsletterPlace(slot: slot, index: index) }
    for block in content {
      for name in held(block) {
        if let found = locate(id, in: block["props"][name].items, slot: self.slot(block, name)) { return found }
      }
    }
    return nil
  }

  static func find(_ id: String, in content: Blocks) -> ChatValue? {
    locate(id, in: content).flatMap { list($0.slot, in: content)?[$0.index] }
  }

  /// The kinds a place takes, of those there are.
  static func kinds(_ types: [String], at slot: String, in content: Blocks) -> [String] {
    let container = holder(of: slot, in: content)?["type"].text
    return types.filter { holds(container, $0) }
  }

  static func insert(_ block: ChatValue, at place: NewsletterPlace, in content: Blocks) -> Blocks? {
    guard var list = self.list(place.slot, in: content),
          holds(holder(of: place.slot, in: content)?["type"].text, block["type"].text) else { return nil }
    list.insert(block, at: max(0, min(place.index, list.count)))
    return replacing(place.slot, with: list, in: content)
  }

  static func remove(_ id: String, in content: Blocks) -> Blocks? {
    guard let place = locate(id, in: content), var list = self.list(place.slot, in: content) else { return nil }
    list.remove(at: place.index)
    return replacing(place.slot, with: list, in: content)
  }

  /// The place is counted in the email as it is now, the moved block still in it.
  static func move(_ id: String, to place: NewsletterPlace, in content: Blocks) -> Blocks? {
    guard let from = locate(id, in: content), let block = find(id, in: content),
          holds(holder(of: place.slot, in: content)?["type"].text, block["type"].text),
          list(place.slot, in: content) != nil, list(place.slot, in: [block]) == nil
            || place.slot == NewsletterPlace.root else { return nil }
    let index = from.slot == place.slot && from.index < place.index ? place.index - 1 : place.index
    let target = NewsletterPlace(slot: place.slot, index: index)
    guard from != target else { return nil }
    return remove(id, in: content).flatMap { insert(block, at: target, in: $0) }
  }

  static func update(_ id: String, props: ChatValue, in content: Blocks) -> Blocks? {
    guard let place = locate(id, in: content), var list = self.list(place.slot, in: content) else { return nil }
    list[place.index] = list[place.index].changing("props", to: props)
    return replacing(place.slot, with: list, in: content)
  }

  /// A copy goes right after the block, it and all it holds under names of their own.
  static func duplicate(_ id: String, in content: Blocks) -> (content: Blocks, id: String)? {
    guard let place = locate(id, in: content), let block = find(id, in: content) else { return nil }
    let copy = renamed(block)
    return insert(copy, at: NewsletterPlace(slot: place.slot, index: place.index + 1), in: content)
      .map { ($0, self.id(copy)) }
  }

  /// One step earlier or later as the email is read: past its neighbour, then into the next column, then out of what
  /// holds it. Nil at the very start and end.
  static func step(_ id: String, by step: Int, in content: Blocks) -> Blocks? {
    guard let place = locate(id, in: content), let list = self.list(place.slot, in: content) else { return nil }
    if list.indices.contains(place.index + step) {
      return move(id, to: NewsletterPlace(slot: place.slot, index: place.index + (step > 0 ? 2 : -1)), in: content)
    }
    guard let holder = self.holder(of: place.slot, in: content),
          let around = locate(self.id(holder), in: content) else { return nil }
    let slots = shown(holder).map { slot(holder, $0) }
    if let column = slots.firstIndex(of: place.slot), slots.indices.contains(column + step) {
      let next = slots[column + step]
      let count = self.list(next, in: content)?.count ?? 0
      return move(id, to: NewsletterPlace(slot: next, index: step > 0 ? 0 : count), in: content)
    }
    return move(id, to: NewsletterPlace(slot: around.slot, index: around.index + (step > 0 ? 1 : 0)), in: content)
  }

  struct Inside: Hashable {
    var holder: String
    var type: String
    /// The holder comes after the block, not before it.
    var isBelow: Bool
    /// Which column, counted from one; nil where there is only one place.
    var column: Int?
    var place: NewsletterPlace
  }

  /// The places in the blocks right before and after this one that take it: how a block gets into a card, a section
  /// or a column without a drag.
  static func inside(near id: String, in content: Blocks) -> [Inside] {
    guard let place = locate(id, in: content), let list = self.list(place.slot, in: content),
          let block = find(id, in: content) else { return [] }
    return [-1, 1].flatMap { step -> [Inside] in
      guard list.indices.contains(place.index + step) else { return [] }
      let holder = list[place.index + step]
      let type = holder["type"].text
      guard holds(type, block["type"].text) else { return [] }
      let lists = shown(holder)
      return lists.enumerated().map { index, name in
        Inside(
          holder: self.id(holder), type: type, isBelow: step > 0, column: lists.count > 1 ? index + 1 : nil,
          place: NewsletterPlace(slot: slot(holder, name), index: step > 0 ? 0 : holder["props"][name].items.count))
      }
    }
  }

  private static func replacing(_ slot: String, with list: Blocks, in content: Blocks) -> Blocks {
    if slot == NewsletterPlace.root { return list }
    return content.map { block in
      held(block).reduce(block) { block, name in
        let inner = block["props"][name].items
        let next = self.slot(block, name) == slot ? list : replacing(slot, with: list, in: inner)
        return next == inner ? block : block.changing("props", to: block["props"].changing(name, to: .array(next)))
      }
    }
  }

  private static func renamed(_ block: ChatValue) -> ChatValue {
    let props = block["props"].changing("id", to: .string(block["type"].text + "-" + UUID().uuidString))
    return block.changing("props", to: held(block).reduce(props) { props, name in
      props.changing(name, to: .array(props[name].items.map(renamed)))
    })
  }
}

/// What undo and redo go back to. Typing into one block is one step until its writer pauses, not one a letter.
struct NewsletterHistory {
  private static let limit = 40
  private static let pause: TimeInterval = 1
  private(set) var past: [ChatValue] = []
  private(set) var future: [ChatValue] = []
  private var last: (source: String, date: Date)?

  /// `source` names what is being changed; nil is a step of its own.
  mutating func record(_ before: ChatValue, source: String?, at date: Date = Date()) {
    future = []
    let same = source != nil && last?.source == source && date.timeIntervalSince(last?.date ?? date) < Self.pause
    last = source.map { ($0, date) }
    if !same || past.isEmpty { past = Array(past.suffix(Self.limit - 1)) + [before] }
  }

  mutating func undo(from now: ChatValue) -> ChatValue? {
    guard let before = past.popLast() else { return nil }
    future.append(now)
    last = nil
    return before
  }

  mutating func redo(from now: ChatValue) -> ChatValue? {
    guard let after = future.popLast() else { return nil }
    past.append(now)
    last = nil
    return after
  }
}
