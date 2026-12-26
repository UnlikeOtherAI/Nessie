import CoreGraphics

/// What a finger is on.
enum SheetHit: Equatable {
  case corner
  case column(Int)
  case row(Int)
  case cell(NessieSheetCell)
  case footing(Int)
}

/// One of the four parts frozen rows and columns split a sheet into. Each clips the same sheet, moved by
/// its own share of the scrolling.
struct SheetPane: Equatable {
  let clip: CGRect
  /// Where the sheet's own zero point is on the screen, for this part.
  let origin: CGPoint
  let rows: ClosedRange<Int>
  let columns: ClosedRange<Int>
  let holdsRows: Bool
  let holdsColumns: Bool
}

/// Turns cells into places on the screen and back. Nothing here draws.
struct SheetViewport: Equatable {
  var rows = NessieSheetAxis(count: 1, standard: 1)
  var columns = NessieSheetAxis(count: 1, standard: 1)
  var size = CGSize.zero
  /// The width of the row numbers and the height of the column letters.
  var headings = CGSize.zero
  /// The height of the line of totals at the bottom. A spreadsheet has none.
  var footing: CGFloat = 0
  var scroll = CGPoint.zero
  /// Free space after the last row and column, so a handle there can be held.
  var margin: CGFloat = 0

  /// Frozen rows and columns never take more than two thirds of a small screen. The rest would be out of reach.
  var frozenRows: Int { fitting(rows, in: size.height - headings.height - footing) }
  var frozenColumns: Int { fitting(columns, in: size.width - headings.width) }
  var frozenSize: CGSize {
    CGSize(width: columns.offset(of: frozenColumns + 1), height: rows.offset(of: frozenRows + 1))
  }

  var content: CGSize {
    CGSize(width: headings.width + columns.length + margin, height: headings.height + rows.length + margin + footing)
  }

  var furthest: CGPoint {
    CGPoint(x: max(0, content.width - size.width), y: max(0, content.height - size.height))
  }

  private func fitting(_ axis: NessieSheetAxis, in space: CGFloat) -> Int {
    guard axis.frozen > 0, space > 0 else { return 0 }
    let limit = space * 2 / 3
    return axis.offset(of: axis.frozen + 1) <= limit ? axis.frozen : max(0, axis.index(at: limit) - 1)
  }

  /// The parts to draw, the scrolling one first and the corner that never moves last.
  var panes: [SheetPane] {
    let frozen = frozenSize
    let edge = CGPoint(x: headings.width + frozen.width, y: headings.height + frozen.height)
    let still = CGPoint(x: headings.width, y: headings.height)
    let moved = CGPoint(x: still.x - scroll.x, y: still.y - scroll.y)
    let across = max(0, size.width - edge.x)
    let down = max(0, size.height - footing - edge.y)
    let parts = [
      (CGRect(x: edge.x, y: edge.y, width: across, height: down), false, false),
      (CGRect(x: edge.x, y: still.y, width: across, height: frozen.height), true, false),
      (CGRect(x: still.x, y: edge.y, width: frozen.width, height: down), false, true),
      (CGRect(x: still.x, y: still.y, width: frozen.width, height: frozen.height), true, true)
    ]
    return parts.compactMap { clip, holdsRows, holdsColumns in
      guard clip.width > 0, clip.height > 0 else { return nil }
      let origin = CGPoint(x: holdsColumns ? still.x : moved.x, y: holdsRows ? still.y : moved.y)
      let top = rows.index(at: clip.minY - origin.y)
      let left = columns.index(at: clip.minX - origin.x)
      let bottom = rows.index(at: clip.maxY - origin.y - 0.5)
      let right = columns.index(at: clip.maxX - origin.x - 0.5)
      return SheetPane(
        clip: clip, origin: origin, rows: top...max(top, bottom), columns: left...max(left, right),
        holdsRows: holdsRows, holdsColumns: holdsColumns)
    }
  }

  /// The place of a range inside one part, before that part clips it.
  func frame(_ range: NessieSheetRange, in pane: SheetPane) -> CGRect {
    let left = columns.offset(of: range.left)
    let top = rows.offset(of: range.top)
    return CGRect(
      x: pane.origin.x + left, y: pane.origin.y + top,
      width: columns.offset(of: range.right + 1) - left, height: rows.offset(of: range.bottom + 1) - top)
  }

  /// Where the name of a column stands, or the line under it, as far as it shows.
  func edge(of column: Int, isFooting: Bool) -> CGRect {
    let y = isFooting ? size.height - footing : 0
    let height = isFooting ? footing : headings.height
    guard let pane = panes.first(where: { $0.holdsColumns == (column <= frozenColumns) }) else {
      return CGRect(x: headings.width, y: y, width: 1, height: height)
    }
    let left = max(pane.origin.x + columns.offset(of: column), pane.clip.minX)
    let right = min(pane.origin.x + columns.offset(of: column + 1), pane.clip.maxX)
    return CGRect(x: left, y: y, width: max(1, right - left), height: height)
  }

  /// The part that shows a cell, whether or not the cell is scrolled into it.
  func pane(of cell: NessieSheetCell) -> SheetPane? {
    let holdsRows = cell.row <= frozenRows
    let holdsColumns = cell.column <= frozenColumns
    return panes.first { $0.holdsRows == holdsRows && $0.holdsColumns == holdsColumns }
  }

  /// The cells on the screen, for whoever fetches them: one block for each part.
  var shown: [NessieSheetRange] {
    panes.map { pane in
      NessieSheetRange(
        top: pane.rows.lowerBound, left: pane.columns.lowerBound,
        bottom: pane.rows.upperBound, right: pane.columns.upperBound)
    }
  }

  private func row(at y: CGFloat) -> Int {
    let still = y - headings.height < frozenSize.height
    return rows.index(at: y - headings.height + (still ? 0 : scroll.y))
  }

  private func column(at x: CGFloat) -> Int {
    let still = x - headings.width < frozenSize.width
    return columns.index(at: x - headings.width + (still ? 0 : scroll.x))
  }

  func hit(_ point: CGPoint) -> SheetHit {
    if footing > 0, point.y >= size.height - footing {
      return .footing(point.x < headings.width ? 0 : column(at: point.x))
    }
    switch (point.x < headings.width, point.y < headings.height) {
    case (true, true): return .corner
    case (false, true): return .column(column(at: point.x))
    case (true, false): return .row(row(at: point.y))
    case (false, false): return .cell(NessieSheetCell(row: row(at: point.y), column: column(at: point.x)))
    }
  }

  /// The cell nearest to a finger, also when the finger is over the headings.
  func nearest(_ point: CGPoint) -> NessieSheetCell {
    NessieSheetCell(
      row: row(at: min(max(point.y, headings.height), size.height - footing)),
      column: column(at: min(max(point.x, headings.width), size.width)))
  }

  /// How far to scroll so a cell can be seen whole, moving as little as possible.
  func revealing(_ cell: NessieSheetCell) -> CGPoint {
    var next = scroll
    let frozen = frozenSize
    if cell.column > frozenColumns {
      next.x = reveal(
        start: columns.offset(of: cell.column), length: columns.size(of: cell.column), from: scroll.x,
        lead: frozen.width, space: size.width - headings.width)
    }
    if cell.row > frozenRows {
      next.y = reveal(
        start: rows.offset(of: cell.row), length: rows.size(of: cell.row), from: scroll.y,
        lead: frozen.height, space: size.height - headings.height - footing)
    }
    return CGPoint(x: min(max(0, next.x), furthest.x), y: min(max(0, next.y), furthest.y))
  }

  private func reveal(start: CGFloat, length: CGFloat, from: CGFloat, lead: CGFloat, space: CGFloat) -> CGFloat {
    if start < from + lead || length > space - lead { return start - lead }
    return start + length > from + space ? start + length - space : from
  }

  /// The middle of the two round handles of a selection, where they are on the screen.
  func handles(_ range: NessieSheetRange) -> (first: CGPoint?, last: CGPoint?) {
    func shown(_ cell: NessieSheetCell, _ point: (CGRect) -> CGPoint) -> CGPoint? {
      guard let part = pane(of: cell) else { return nil }
      let place = point(frame(NessieSheetRange(cell), in: part))
      return part.clip.insetBy(dx: -1, dy: -1).contains(place) ? place : nil
    }
    let whole = range.covers(rows: rows.count) || range.covers(columns: columns.count)
    if whole { return (nil, nil) }
    return (shown(range.first) { $0.origin }, shown(range.last) { CGPoint(x: $0.maxX, y: $0.maxY) })
  }

  /// Where a cell is, for a field laid over it. Nil while its part of the sheet has no room at all.
  func place(of cell: NessieSheetCell) -> SheetPlace? {
    pane(of: cell).map { SheetPlace(frame: frame(NessieSheetRange(cell), in: $0), clip: $0.clip) }
  }

  /// The column whose trailing edge is nearest to a place in the headings, within reach of a finger.
  func column(withEdgeAt x: CGFloat, reach: CGFloat) -> Int? {
    let near = Set(panes.flatMap { Array($0.columns) }).compactMap { column -> (column: Int, distance: CGFloat)? in
      guard columns.size(of: column) > 0, let edge = edge(ofColumn: column) else { return nil }
      return (column, abs(edge - x))
    }
    return near.filter { $0.distance < reach }.min { $0.distance < $1.distance }?.column
  }

  /// The trailing edge of a column on the screen, where its width can be dragged.
  func edge(ofColumn column: Int) -> CGFloat? {
    let still = column <= frozenColumns
    let place = headings.width + columns.offset(of: column + 1) - (still ? 0 : scroll.x)
    let start = headings.width + (still ? 0 : frozenSize.width)
    return place >= start && place <= size.width + 1 ? place : nil
  }
}
