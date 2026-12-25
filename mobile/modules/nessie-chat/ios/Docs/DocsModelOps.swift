import Foundation

/// What a line can be turned into, or what can be added below one.
enum DocsLineKind: String, CaseIterable, Hashable {
  case paragraph, heading1, heading2, heading3, bulletList, numberedList, taskList, quote, code, table, rule

  var headingLevel: Int? {
    switch self {
    case .heading1: return 1
    case .heading2: return 2
    case .heading3: return 3
    case .paragraph, .bulletList, .numberedList, .taskList, .quote, .code, .table, .rule: return nil
    }
  }

  var isList: Bool { self == .bulletList || self == .numberedList || self == .taskList }

  /// An empty block of this kind.
  var block: DocsBlock {
    switch self {
    case .paragraph: return .paragraph([])
    case .heading1, .heading2, .heading3: return .heading(level: headingLevel ?? 1, [])
    case .bulletList, .numberedList, .taskList:
      let item = DocsListItem(checked: self == .taskList ? false : nil, blocks: [.paragraph([])])
      return .list(ordered: self == .numberedList, start: 1, tasks: self == .taskList, items: [item])
    case .quote: return .quote([.paragraph([])])
    case .code: return .code(language: "", text: "")
    case .table:
      let row = { (header: Bool) in
        (0..<2).map { _ in
          DocsTableCell(blocks: [.paragraph([])], header: header, colspan: 1, rowspan: 1, widths: [])
        }
      }
      return .table(rows: [row(true), row(false)])
    case .rule: return .rule
    }
  }

  /// The way from a new block of this kind to the line a person types in.
  var entry: [Int] {
    switch self {
    case .bulletList, .numberedList, .taskList: return [0, 0]
    case .quote: return [0]
    case .table: return [0, 0, 0]
    case .paragraph, .heading1, .heading2, .heading3, .code, .rule: return []
    }
  }
}

/// Where a line that opens a list item stands.
struct DocsItemPlace {
  var list: [Int]
  var item: Int
  var ordered: Bool
  var tasks: Bool
}

extension Array where Element == DocsBlock {
  /// Set when the line is the first block of a list item.
  func docsItemPlace(_ path: [Int]) -> DocsItemPlace? {
    guard path.count >= 3, path.last == 0 else { return nil }
    let list = Array<Int>(path.dropLast(2))
    guard case .list(let ordered, _, let tasks, _)? = docsBlock(at: list) else { return nil }
    return DocsItemPlace(list: list, item: path[path.count - 2], ordered: ordered, tasks: tasks)
  }

  /// The kinds the line has, as the web editor's buttons show them: a line of a list can be in a quote too.
  func docsKinds(_ path: [Int]) -> Set<DocsLineKind> {
    var kinds: Set<DocsLineKind> = []
    switch docsBlock(at: path) {
    case .heading(let level, _)?:
      if let kind = DocsLineKind.allCases.first(where: { $0.headingLevel == level }) { kinds.insert(kind) }
    case .code?: kinds.insert(.code)
    default: break
    }
    if let place = docsItemPlace(path) {
      kinds.insert(place.tasks ? .taskList : place.ordered ? .numberedList : .bulletList)
    }
    if path.count > 1, case .quote? = docsBlock(at: Array<Int>(path.dropLast())) { kinds.insert(.quote) }
    return kinds
  }

  mutating func docsType(_ path: [Int], _ text: String) {
    docsSiblings(of: path) { blocks, index in
      switch blocks[index] {
      case .paragraph(var items):
        items.docsType(text)
        blocks[index] = .paragraph(items)
      case .heading(let level, var items):
        items.docsType(text)
        blocks[index] = .heading(level: level, items)
      case .code(let language, _):
        blocks[index] = .code(language: language, text: text)
      case .quote, .list, .table, .image, .rule, .embed, .unsupported:
        break
      }
    }
  }

  /// Changes the runs of a paragraph or heading. Nil when the line has none.
  @discardableResult
  mutating func docsRuns<Result>(_ path: [Int], _ change: (inout [DocsInline]) -> Result) -> Result? {
    let result = docsSiblings(of: path) { blocks, index -> Result? in
      switch blocks[index] {
      case .paragraph(var items):
        let result = change(&items)
        blocks[index] = .paragraph(items)
        return result
      case .heading(let level, var items):
        let result = change(&items)
        blocks[index] = .heading(level: level, items)
        return result
      case .quote, .list, .code, .table, .image, .rule, .embed, .unsupported:
        return nil
      }
    }
    return result ?? nil
  }

  /// Takes one item out of its list, leaving its blocks where the list was split. Says where the line now is.
  private mutating func docsLift(_ place: DocsItemPlace) -> [Int] {
    let moved = docsSiblings(of: place.list) { blocks, index -> Int? in
      guard case .list(let ordered, let start, let tasks, let items) = blocks[index],
        items.indices.contains(place.item)
      else { return nil }
      let before = Array<DocsListItem>(items[..<place.item])
      let after = Array<DocsListItem>(items[(place.item + 1)...])
      var replacement: [DocsBlock] = []
      if !before.isEmpty { replacement.append(.list(ordered: ordered, start: start, tasks: tasks, items: before)) }
      let position = index + replacement.count
      replacement += items[place.item].blocks
      if !after.isEmpty {
        let next = ordered ? start + place.item + 1 : 1
        replacement.append(.list(ordered: ordered, start: next, tasks: tasks, items: after))
      }
      blocks.replaceSubrange(index...index, with: replacement)
      return position
    }
    guard let position = moved ?? nil else { return place.list + [place.item, 0] }
    return Array<Int>(place.list.dropLast()) + [position]
  }

  /// Joins the list at `path` with a like neighbour before and after it. Says where its first item went.
  private mutating func docsJoin(_ path: [Int]) -> (list: [Int], item: Int) {
    let joined = docsSiblings(of: path) { blocks, index -> (Int, Int) in
      func alike(_ first: Int, _ second: Int) -> DocsBlock? {
        guard blocks.indices.contains(first), blocks.indices.contains(second),
          case .list(let ordered, let start, let tasks, let items) = blocks[first],
          case .list(let other, _, let otherTasks, let more) = blocks[second],
          ordered == other, tasks == otherTasks
        else { return nil }
        return .list(ordered: ordered, start: start, tasks: tasks, items: items + more)
      }
      var position = index
      var item = 0
      if case .list(_, _, _, let earlier)? = blocks.indices.contains(index - 1) ? blocks[index - 1] : nil,
        let merged = alike(index - 1, index) {
        item = earlier.count
        blocks.replaceSubrange((index - 1)...index, with: [merged])
        position -= 1
      }
      if let merged = alike(position, position + 1) {
        blocks.replaceSubrange(position...(position + 1), with: [merged])
      }
      return (position, item)
    }
    guard let joined else { return (path, 0) }
    return (Array<Int>(path.dropLast()) + [joined.0], joined.1)
  }

  private mutating func docsReplaceBlock(_ path: [Int], with block: DocsBlock) {
    docsSiblings(of: path) { blocks, index in blocks[index] = block }
  }

  /// Turns a text line into another kind, as the web editor's style menu does. Says where the line is afterwards.
  mutating func docsSetKind(_ path: [Int], _ kind: DocsLineKind) -> [Int] {
    let runs: [DocsInline]
    switch docsBlock(at: path) {
    case .paragraph(let items)?, .heading(_, let items)?: runs = items
    case .code(_, let text)?: runs = DocsStyle().runs(text)
    default: return path
    }
    let place = docsItemPlace(path)
    if kind.isList { return docsList(path, kind: kind, runs: runs, place: place) }
    if kind == .quote { return docsQuote(path, place: place) }
    guard kind != .table, kind != .rule else { return path }
    let target = place.map { docsLift($0) } ?? path
    if let level = kind.headingLevel {
      docsReplaceBlock(target, with: .heading(level: level, runs))
    } else if kind == .code {
      docsReplaceBlock(target, with: .code(language: "", text: runs.docsText))
    } else {
      docsReplaceBlock(target, with: .paragraph(runs))
    }
    return target
  }

  private mutating func docsList(_ path: [Int], kind: DocsLineKind, runs: [DocsInline], place: DocsItemPlace?)
    -> [Int] {
    let ordered = kind == .numberedList
    let tasks = kind == .taskList
    guard let place else {
      let item = DocsListItem(checked: tasks ? false : nil, blocks: [.paragraph(runs)])
      docsReplaceBlock(path, with: .list(ordered: ordered, start: 1, tasks: tasks, items: [item]))
      let joined = docsJoin(path)
      return joined.list + [joined.item, 0]
    }
    // The kind a list already is takes the item out of it.
    if place.ordered == ordered, place.tasks == tasks { return docsLift(place) }
    docsSiblings(of: place.list) { blocks, index in
      guard case .list(_, let start, _, var items) = blocks[index] else { return }
      for position in items.indices { items[position].checked = tasks ? (items[position].checked ?? false) : nil }
      blocks[index] = .list(ordered: ordered, start: ordered ? start : 1, tasks: tasks, items: items)
    }
    return path
  }

  private mutating func docsQuote(_ path: [Int], place: DocsItemPlace?) -> [Int] {
    let parent = Array<Int>(path.dropLast())
    if !parent.isEmpty, case .quote(let inner)? = docsBlock(at: parent) {
      docsSiblings(of: parent) { blocks, index in blocks.replaceSubrange(index...index, with: inner) }
      return Array<Int>(parent.dropLast()) + [(parent.last ?? 0) + (path.last ?? 0)]
    }
    let target = place.map { docsLift($0) } ?? path
    docsSiblings(of: target) { blocks, index in blocks[index] = .quote([blocks[index]]) }
    return target + [0]
  }

  /// Adds an empty block after the line. A list kind inside such a list adds an item. Says where to type.
  mutating func docsInsert(after path: [Int], _ kind: DocsLineKind) -> [Int] {
    guard !path.isEmpty else {
      append(kind.block)
      return [count - 1] + kind.entry
    }
    if kind.isList, let place = docsItemPlace(path), place.ordered == (kind == .numberedList),
      place.tasks == (kind == .taskList) {
      docsSiblings(of: place.list) { blocks, index in
        guard case .list(let ordered, let start, let tasks, var items) = blocks[index] else { return }
        let item = DocsListItem(checked: tasks ? false : nil, blocks: [.paragraph([])])
        items.insert(item, at: Swift.min(place.item + 1, items.count))
        blocks[index] = .list(ordered: ordered, start: start, tasks: tasks, items: items)
      }
      return place.list + [place.item + 1, 0]
    }
    docsSiblings(of: path) { blocks, index in blocks.insert(kind.block, at: index + 1) }
    return Array<Int>(path.dropLast()) + [(path.last ?? 0) + 1] + kind.entry
  }

  /// Moves an item among its list, or a block among its neighbours. Says where it went.
  mutating func docsMove(_ path: [Int], by step: Int) -> [Int] {
    if let place = docsItemPlace(path) {
      let target = place.item + step
      docsSiblings(of: place.list) { blocks, index in
        guard case .list(let ordered, let start, let tasks, var items) = blocks[index],
          items.indices.contains(place.item), items.indices.contains(target)
        else { return }
        items.swapAt(place.item, target)
        blocks[index] = .list(ordered: ordered, start: start, tasks: tasks, items: items)
      }
      guard case .list(_, _, _, let items)? = docsBlock(at: place.list), items.indices.contains(target) else {
        return path
      }
      return place.list + [target, 0]
    }
    let moved = docsSiblings(of: path) { blocks, index -> Bool in
      guard blocks.indices.contains(index + step) else { return false }
      blocks.swapAt(index, index + step)
      return true
    }
    guard moved == true else { return path }
    docsPrune()
    return Array<Int>(path.dropLast()) + [(path.last ?? 0) + step]
  }

  /// Puts an item under the one before it.
  mutating func docsIndent(_ path: [Int]) -> [Int] {
    guard let place = docsItemPlace(path), place.item > 0 else { return path }
    let moved = docsSiblings(of: place.list) { blocks, index -> [Int]? in
      guard case .list(let ordered, let start, let tasks, var items) = blocks[index],
        items.indices.contains(place.item)
      else { return nil }
      let item = items.remove(at: place.item)
      var above = items[place.item - 1].blocks
      let tail: [Int]
      if case .list(let inner, let first, let innerTasks, var children)? = above.last, inner == ordered,
        innerTasks == tasks {
        children.append(item)
        above[above.count - 1] = .list(ordered: inner, start: first, tasks: innerTasks, items: children)
        tail = [above.count - 1, children.count - 1, 0]
      } else {
        above.append(.list(ordered: ordered, start: 1, tasks: tasks, items: [item]))
        tail = [above.count - 1, 0, 0]
      }
      items[place.item - 1].blocks = above
      blocks[index] = .list(ordered: ordered, start: start, tasks: tasks, items: items)
      return [place.item - 1] + tail
    }
    guard let tail = moved ?? nil else { return path }
    return place.list + tail
  }

  /// Moves an item out one level; an item of the outermost list leaves the list.
  mutating func docsOutdent(_ path: [Int]) -> [Int] {
    guard let place = docsItemPlace(path) else { return path }
    // The list itself sits in an item of another list.
    guard place.list.count >= 3 else { return docsLift(place) }
    let outer = Array<Int>(place.list.dropLast(2))
    guard case .list(_, _, let outerTasks, _)? = docsBlock(at: outer) else { return docsLift(place) }
    let parent = place.list[place.list.count - 2]
    let taken = docsSiblings(of: place.list) { blocks, index -> DocsListItem? in
      guard case .list(let ordered, let start, let tasks, var items) = blocks[index],
        items.indices.contains(place.item)
      else { return nil }
      let item = items.remove(at: place.item)
      blocks[index] = .list(ordered: ordered, start: start, tasks: tasks, items: items)
      return item
    }
    guard var item = taken ?? nil else { return path }
    item.checked = outerTasks ? (item.checked ?? false) : nil
    docsSiblings(of: outer) { blocks, index in
      guard case .list(let ordered, let start, let tasks, var items) = blocks[index] else { return }
      items.insert(item, at: Swift.min(parent + 1, items.count))
      blocks[index] = .list(ordered: ordered, start: start, tasks: tasks, items: items)
    }
    docsPrune()
    return outer + [parent + 1, 0]
  }

  /// Removes the line. A line that opens a list item takes the whole item with it.
  mutating func docsDelete(_ path: [Int]) {
    if let place = docsItemPlace(path) {
      docsSiblings(of: place.list) { blocks, index in
        guard case .list(let ordered, let start, let tasks, var items) = blocks[index],
          items.indices.contains(place.item)
        else { return }
        items.remove(at: place.item)
        blocks[index] = .list(ordered: ordered, start: start, tasks: tasks, items: items)
      }
    } else {
      docsSiblings(of: path) { blocks, index in _ = blocks.remove(at: index) }
    }
    docsPrune()
  }

  mutating func docsCheck(_ path: [Int]) {
    guard let place = docsItemPlace(path) else { return }
    docsSiblings(of: place.list) { blocks, index in
      guard case .list(let ordered, let start, let tasks, var items) = blocks[index],
        items.indices.contains(place.item), let checked = items[place.item].checked
      else { return }
      items[place.item].checked = !checked
      blocks[index] = .list(ordered: ordered, start: start, tasks: tasks, items: items)
    }
  }
}
