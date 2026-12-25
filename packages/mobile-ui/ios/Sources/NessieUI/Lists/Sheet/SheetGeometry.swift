import CoreGraphics

/// One cell of a sheet. Rows and columns count from 1, as their headings do.
public struct NessieSheetCell: Hashable, Sendable {
  public var row: Int
  public var column: Int

  public init(row: Int, column: Int) {
    self.row = row
    self.column = column
  }

  /// The name people write in a formula: `B4`.
  public var name: String { NessieSheetCell.columnName(column) + String(row) }

  /// The letters of a column: `A`, `Z`, `AA`, `XFD`.
  public static func columnName(_ column: Int) -> String {
    var rest = max(1, column)
    var letters = ""
    while rest > 0 {
      let digit = (rest - 1) % 26
      if let scalar = UnicodeScalar(65 + digit) { letters = String(scalar) + letters }
      rest = (rest - 1 - digit) / 26
    }
    return letters
  }
}

/// A block of cells. Both ends are part of it, and the first is always the top left one.
public struct NessieSheetRange: Hashable, Sendable {
  public let top: Int
  public let left: Int
  public let bottom: Int
  public let right: Int

  public init(top: Int, left: Int, bottom: Int, right: Int) {
    self.top = min(top, bottom)
    self.left = min(left, right)
    self.bottom = max(top, bottom)
    self.right = max(left, right)
  }

  public init(_ first: NessieSheetCell, _ second: NessieSheetCell? = nil) {
    let other = second ?? first
    self.init(top: first.row, left: first.column, bottom: other.row, right: other.column)
  }

  public var first: NessieSheetCell { NessieSheetCell(row: top, column: left) }
  public var last: NessieSheetCell { NessieSheetCell(row: bottom, column: right) }
  public var isOneCell: Bool { top == bottom && left == right }

  /// `B4` for one cell and `B4:C9` for more.
  public var name: String { isOneCell ? first.name : first.name + ":" + last.name }

  public func contains(_ cell: NessieSheetCell) -> Bool {
    (top...bottom).contains(cell.row) && (left...right).contains(cell.column)
  }

  func covers(rows: Int) -> Bool { top == 1 && bottom >= rows }
  func covers(columns: Int) -> Bool { left == 1 && right >= columns }
}

/// The sizes of the rows, or of the columns. Only what differs from the standard size is listed, so
/// ten thousand rows cost no more than ten.
public struct NessieSheetAxis: Equatable, Sendable {
  /// Neighbours of one size. A size of 0 hides them.
  public struct Run: Equatable, Sendable {
    public let start: Int
    public let end: Int
    public let size: CGFloat

    public init(start: Int, end: Int, size: CGFloat) {
      self.start = start
      self.end = end
      self.size = size
    }
  }

  public let count: Int
  public let standard: CGFloat
  public let runs: [Run]
  /// How many of the first ones stay in place while the rest scroll.
  public let frozen: Int
  private let starts: [CGFloat]

  public init(count: Int, standard: CGFloat, runs: [Run] = [], frozen: Int = 0) {
    let last = max(1, count)
    var kept: [Run] = []
    var edges: [CGFloat] = []
    var next = 1
    var edge: CGFloat = 0
    for run in runs.sorted(by: { $0.start < $1.start }) {
      let start = max(run.start, next)
      let end = min(run.end, last)
      guard start <= end else { continue }
      edge += CGFloat(start - next) * standard
      kept.append(Run(start: start, end: end, size: max(0, run.size)))
      edges.append(edge)
      edge += CGFloat(end - start + 1) * max(0, run.size)
      next = end + 1
    }
    self.count = last
    self.standard = standard
    self.runs = kept
    self.frozen = min(max(0, frozen), last)
    starts = edges
  }

  /// The same rows or columns, drawn larger or smaller.
  func scaled(_ scale: CGFloat) -> NessieSheetAxis {
    NessieSheetAxis(
      count: count, standard: standard * scale,
      runs: runs.map { Run(start: $0.start, end: $0.end, size: $0.size * scale) }, frozen: frozen)
  }

  /// Everything the sheet holds in this direction.
  public var length: CGFloat { offset(of: count + 1) }

  /// The distance from the first one to this one's leading edge.
  public func offset(of index: Int) -> CGFloat {
    let index = min(max(1, index), count + 1)
    guard let near = lastRun(where: { runs[$0].start < index }) else { return CGFloat(index - 1) * standard }
    let run = runs[near]
    let inside = CGFloat(min(index, run.end + 1) - run.start) * run.size
    return starts[near] + inside + CGFloat(max(0, index - run.end - 1)) * standard
  }

  public func size(of index: Int) -> CGFloat {
    guard let near = lastRun(where: { runs[$0].start <= index }), index <= runs[near].end else { return standard }
    return runs[near].size
  }

  /// The one a distance falls on. Hidden ones have no width, so none is ever returned from the middle.
  public func index(at distance: CGFloat) -> Int {
    guard distance > 0, standard > 0 else { return firstShown }
    guard let near = lastRun(where: { starts[$0] <= distance }) else {
      return min(count, 1 + Int(distance / standard))
    }
    let run = runs[near]
    let inside = distance - starts[near]
    let whole = CGFloat(run.end - run.start + 1) * run.size
    if inside < whole { return min(run.end, run.start + Int(inside / run.size)) }
    return min(count, run.end + 1 + Int((inside - whole) / standard))
  }

  /// The next one a person can see in a direction, or the same one at the edge of the sheet.
  public func step(from index: Int, by direction: Int) -> Int {
    var next = index + direction
    while (1...count).contains(next) {
      if size(of: next) > 0 { return next }
      guard let run = runs.first(where: { ($0.start...$0.end).contains(next) }) else { return next }
      next = direction > 0 ? run.end + 1 : run.start - 1
    }
    return index
  }

  private var firstShown: Int { size(of: 1) > 0 ? 1 : step(from: 1, by: 1) }

  private func lastRun(where matches: (Int) -> Bool) -> Int? {
    var low = 0
    var high = runs.count
    while low < high {
      let middle = (low + high) / 2
      if matches(middle) { low = middle + 1 } else { high = middle }
    }
    return low > 0 ? low - 1 : nil
  }
}
