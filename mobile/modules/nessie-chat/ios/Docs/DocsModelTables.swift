import Foundation

/// What can be done to the rows and columns of a table.
enum DocsTableChange: String, CaseIterable, Hashable {
  case addRow, addColumn, removeRow, removeColumn
}

extension Array where Element == DocsBlock {
  /// The table a line stands in, with the row and cell of the line. Cells that span rows or columns leave the
  /// shape to the web editor, so such a table answers nil.
  func docsCell(_ path: [Int]) -> (table: [Int], row: Int, column: Int)? {
    var length = path.count - 3
    while length > 0 {
      let table = Array<Int>(path.prefix(length))
      if case .table(let rows)? = docsBlock(at: table) {
        let spans = rows.contains { $0.contains { $0.colspan != 1 || $0.rowspan != 1 } }
        return spans ? nil : (table, path[length], path[length + 1])
      }
      length -= 1
    }
    return nil
  }

  /// Changes the table the line is in. Says where to carry on typing.
  mutating func docsTable(_ path: [Int], _ change: DocsTableChange) -> [Int] {
    guard let place = docsCell(path) else { return path }
    let empty = { (header: Bool) in
      DocsTableCell(blocks: [.paragraph([])], header: header, colspan: 1, rowspan: 1, widths: [])
    }
    docsSiblings(of: place.table) { blocks, index in
      guard case .table(var rows) = blocks[index], rows.indices.contains(place.row) else { return }
      switch change {
      case .addRow:
        rows.insert(rows[place.row].map { _ in empty(false) }, at: place.row + 1)
      case .addColumn:
        for row in rows.indices {
          let header = rows[row].indices.contains(place.column) && rows[row][place.column].header
          rows[row].insert(empty(header), at: Swift.min(place.column + 1, rows[row].count))
        }
      case .removeRow:
        rows.remove(at: place.row)
      case .removeColumn:
        for row in rows.indices where rows[row].indices.contains(place.column) { rows[row].remove(at: place.column) }
      }
      blocks[index] = .table(rows: rows)
    }
    docsPrune()
    switch change {
    case .addRow: return place.table + [place.row + 1, place.column, 0]
    case .addColumn: return place.table + [place.row, place.column + 1, 0]
    case .removeRow, .removeColumn: return place.table
    }
  }
}
