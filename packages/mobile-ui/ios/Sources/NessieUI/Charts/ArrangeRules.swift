// Where the tiles of an arrange grid go: the same rules in the three halves, tested on their own.
// Tiles rise as far as they can, and a tile in the way of the one just moved is pushed down.

/// A tile's place and size in grid cells, with the sizes it may take.
public struct NessieArrangeItem: Equatable, Identifiable, Sendable {
  public let id: String
  /// The tile's name, read out with its controls.
  public let title: String
  public var column: Int
  public var row: Int
  public var width: Int
  public var height: Int
  let minWidth: Int
  let maxWidth: Int
  let minHeight: Int
  let maxHeight: Int

  public init(
    id: String, title: String, column: Int, row: Int, width: Int, height: Int, minWidth: Int = 1,
    maxWidth: Int = 12, minHeight: Int = 1, maxHeight: Int = 40
  ) {
    self.id = id
    self.title = title
    self.column = column
    self.row = row
    self.width = width
    self.height = height
    self.minWidth = minWidth
    self.maxWidth = maxWidth
    self.minHeight = minHeight
    self.maxHeight = maxHeight
  }

  func sharesColumns(_ other: NessieArrangeItem) -> Bool {
    column < other.column + other.width && other.column < column + width
  }

  func overlaps(_ other: NessieArrangeItem) -> Bool {
    sharesColumns(other) && row < other.row + other.height && other.row < row + height
  }
}

public enum NessieArrangeStep: Sendable {
  // swiftlint:disable:next identifier_name
  case up, down, left, right
}

/// The order a person reads the tiles in: row by row.
func arrangeOrder(_ items: [NessieArrangeItem]) -> [Int] {
  items.indices.sorted { (items[$0].row, items[$0].column) < (items[$1].row, items[$1].column) }
}

/// Closes gaps and ends overlaps. `first` wins its row against a tile that starts on the same one.
func arrangeSettled(_ items: [NessieArrangeItem], first: String? = nil) -> [NessieArrangeItem] {
  var result = items
  let order = items.indices.sorted { left, right in
    let one = (items[left].row, items[left].id == first ? 0 : 1, items[left].column)
    let two = (items[right].row, items[right].id == first ? 0 : 1, items[right].column)
    return one < two
  }
  var placed: [NessieArrangeItem] = []
  for index in order {
    var item = result[index]
    while placed.contains(where: item.overlaps) { item.row += 1 }
    while item.row > 0 {
      var higher = item
      higher.row -= 1
      if placed.contains(where: higher.overlaps) { break }
      item = higher
    }
    placed.append(item)
    result[index] = item
  }
  return result
}

/// One step: past the tile above or below it, or one column across.
func arrangeStepped(
  _ items: [NessieArrangeItem], id: String, step: NessieArrangeStep, columns: Int
) -> [NessieArrangeItem] {
  guard let index = items.firstIndex(where: { $0.id == id }) else { return items }
  var result = items
  let item = items[index]
  let others = items.filter { $0.id != id && item.sharesColumns($0) }
  switch step {
  case .up:
    guard let above = others.filter({ $0.row < item.row }).max(by: { $0.row < $1.row }) else { return items }
    result[index].row = above.row
    return arrangeSettled(result, first: id)
  case .down:
    guard let below = others.filter({ $0.row > item.row }).min(by: { $0.row < $1.row }),
      let other = items.firstIndex(where: { $0.id == below.id })
    else { return items }
    result[other].row = item.row
    return arrangeSettled(result, first: below.id)
  case .left, .right:
    let column = min(max(item.column + (step == .left ? -1 : 1), 0), max(columns - item.width, 0))
    guard column != item.column else { return items }
    result[index].column = column
    return arrangeSettled(result, first: id)
  }
}

/// A tile let go at a cell: above a tile whose upper half it is over, below one whose lower half it is.
/// The others count where they stand once it has left, so carrying it past one is enough to trade places.
func arrangeDropped(
  _ items: [NessieArrangeItem], id: String, column: Int, row: Int, columns: Int
) -> [NessieArrangeItem] {
  guard let index = items.firstIndex(where: { $0.id == id }) else { return items }
  var result = items
  result[index].column = min(max(column, 0), max(columns - items[index].width, 0))
  let others = arrangeSettled(items.filter { $0.id != id })
  var target = max(row, 0)
  for other in others where result[index].sharesColumns(other) {
    guard target >= other.row, target < other.row + other.height else { continue }
    target = target * 2 <= other.row * 2 + other.height ? other.row : other.row + other.height
  }
  result[index].row = target
  for other in others {
    if let place = result.firstIndex(where: { $0.id == other.id }) { result[place] = other }
  }
  return arrangeSettled(result, first: id)
}

/// A new size, held to the tile's limits; a tile at the right edge grows to the left.
func arrangeResized(
  _ items: [NessieArrangeItem], id: String, width: Int, height: Int, columns: Int
) -> [NessieArrangeItem] {
  guard let index = items.firstIndex(where: { $0.id == id }) else { return items }
  var result = items
  let item = items[index]
  let wide = min(max(width, min(item.minWidth, columns)), min(item.maxWidth, columns))
  result[index].width = wide
  result[index].height = min(max(height, item.minHeight), item.maxHeight)
  result[index].column = min(item.column, columns - wide)
  return arrangeSettled(result, first: id)
}
