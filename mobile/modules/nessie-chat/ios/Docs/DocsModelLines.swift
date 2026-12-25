import Foundation

/// What stands before a line that opens a list item.
enum DocsMarker: Hashable {
  case plain, bullet
  case number(Int)
  case task(Bool)
}

/// One row of the editor: a block with no blocks of its own, or a table standing above its cells.
struct DocsEditorLine: Hashable, Identifiable {
  /// Where the block is: a quote adds a child index, a list an item and a block, a table a row, cell and block.
  var path: [Int]
  var block: DocsBlock
  var depth = 0
  var marker: DocsMarker = .plain
  var quoted = false
  /// The row and column of the cell the line is in, counted from one.
  var row: Int?
  var column: Int?

  var id: [Int] { path }

  /// Text a person can type over.
  var isText: Bool {
    switch block {
    case .paragraph, .heading, .code: return true
    case .quote, .list, .table, .image, .rule, .embed, .unsupported: return false
    }
  }

  /// What the text field of the line holds.
  var text: String {
    if case .code(_, let text) = block { return text }
    return block.words
  }
}

extension Array where Element == DocsBlock {
  var docsLines: [DocsEditorLine] { docsLines(under: DocsEditorLine(path: [], block: .rule)) }

  private func docsLines(under context: DocsEditorLine) -> [DocsEditorLine] {
    enumerated().flatMap { index, block -> [DocsEditorLine] in
      var here = context
      here.path = context.path + [index]
      here.block = block
      here.marker = index == 0 ? context.marker : .plain
      switch block {
      case .quote(let blocks):
        here.quoted = true
        return blocks.docsLines(under: here)
      case .list(let ordered, let start, _, let items):
        return items.enumerated().flatMap { number, item -> [DocsEditorLine] in
          var inner = here
          inner.path = here.path + [number]
          inner.depth = context.depth + 1
          inner.marker = item.checked.map { DocsMarker.task($0) }
            ?? (ordered ? .number(start + number) : .bullet)
          return item.blocks.docsLines(under: inner)
        }
      case .table(let rows):
        let cells = rows.enumerated().flatMap { row, values -> [DocsEditorLine] in
          values.enumerated().flatMap { column, cell -> [DocsEditorLine] in
            var inner = here
            inner.path = here.path + [row, column]
            inner.marker = .plain
            inner.row = row + 1
            inner.column = column + 1
            return cell.blocks.docsLines(under: inner)
          }
        }
        return [here] + cells
      case .paragraph, .heading, .code, .image, .rule, .embed, .unsupported:
        return [here]
      }
    }
  }

  func docsBlock(at path: [Int]) -> DocsBlock? {
    var copy = self
    return copy.docsSiblings(of: path) { blocks, index in blocks[index] }
  }

  /// Runs `change` on the blocks that hold the one at `path`, with its place among them.
  @discardableResult
  mutating func docsSiblings<Result>(of path: [Int], _ change: (inout [DocsBlock], Int) -> Result) -> Result? {
    guard let index = path.first, indices.contains(index) else { return nil }
    if path.count == 1 { return change(&self, index) }
    var rest = Array<Int>(path.dropFirst())
    switch self[index] {
    case .quote(var blocks):
      let result = blocks.docsSiblings(of: rest, change)
      self[index] = .quote(blocks)
      return result
    case .list(let ordered, let start, let tasks, var items):
      let item = rest.removeFirst()
      guard items.indices.contains(item) else { return nil }
      let result = items[item].blocks.docsSiblings(of: rest, change)
      self[index] = .list(ordered: ordered, start: start, tasks: tasks, items: items)
      return result
    case .table(var rows):
      guard rest.count > 2 else { return nil }
      let row = rest.removeFirst()
      let cell = rest.removeFirst()
      guard rows.indices.contains(row), rows[row].indices.contains(cell) else { return nil }
      let result = rows[row][cell].blocks.docsSiblings(of: rest, change)
      self[index] = .table(rows: rows)
      return result
    case .paragraph, .heading, .code, .image, .rule, .embed, .unsupported:
      return nil
    }
  }

  /// Drops containers an edit left empty, and keeps what the web editor requires: an item opens with a text block
  /// and a cell holds at least one.
  mutating func docsPrune() {
    self = compactMap { block -> DocsBlock? in
      switch block {
      case .quote(var blocks):
        blocks.docsPrune()
        return blocks.isEmpty ? nil : .quote(blocks)
      case .list(let ordered, let start, let tasks, let items):
        let kept = items.compactMap { item -> DocsListItem? in
          var next = item
          next.blocks.docsPrune()
          guard let first = next.blocks.first else { return nil }
          if !first.isTextBlock { next.blocks.insert(.paragraph([]), at: 0) }
          return next
        }
        return kept.isEmpty ? nil : .list(ordered: ordered, start: start, tasks: tasks, items: kept)
      case .table(let rows):
        let kept = rows.filter { !$0.isEmpty }.map { row in
          row.map { cell -> DocsTableCell in
            var next = cell
            next.blocks.docsPrune()
            if next.blocks.isEmpty { next.blocks = [.paragraph([])] }
            return next
          }
        }
        return kept.isEmpty ? nil : .table(rows: kept)
      case .paragraph, .heading, .code, .image, .rule, .embed, .unsupported:
        return block
      }
    }
  }
}
