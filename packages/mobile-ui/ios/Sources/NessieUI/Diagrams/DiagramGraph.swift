import CoreGraphics

/// One level of a diagram: boxes in layers along the arrows, with as few crossings as a few passes find.
/// `main` runs along the arrows and `cross` beside them, so the four directions share one set of rules.
struct DiagramGraph {
  struct Item: Equatable {
    let id: String
    let size: CGSize
    /// Extra width kept free for an arrow from the box to itself.
    var room: CGFloat = 0
  }

  struct Edge: Equatable {
    let link: Int
    let source: String
    let target: String
    var label: CGSize = .zero
  }

  /// A place in a layer: a box, a bend of a long arrow, or the words of one.
  struct Cell {
    let item: Int?
    let main: CGFloat
    let cross: CGFloat
    var center: CGFloat = 0
    var before: [Int] = []
    var after: [Int] = []
  }

  struct Placed {
    var rects: [String: CGRect] = [:]
    var size: CGSize = .zero
    /// For each link, the stretches its bends run straight through, and where its words stand.
    var bends: [Int: [(CGPoint, CGPoint)]] = [:]
    var labels: [Int: CGRect] = [:]
    /// Links laid out against their own direction, to keep the picture free of circles.
    var turned: Set<Int> = []
  }

  static let itemGap = NessieSpace.s24
  static let bendGap = NessieSpace.s12
  static let layerGap = 2 * NessieSpace.s24
  static let perRow = 3

  let items: [Item]
  let edges: [Edge]
  let direction: NessieDiagram.Direction

  private var vertical: Bool { direction == .downward || direction == .upward }

  func place() -> Placed {
    var placed = Placed()
    guard !items.isEmpty else { return placed }
    let index = Dictionary(items.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { first, _ in first })
    let plain = edges.filter { $0.source != $0.target && index[$0.source] != nil && index[$0.target] != nil }
    var ends = plain.map { (from: index[$0.source] ?? 0, into: index[$0.target] ?? 0) }
    for turned in Self.turned(ends, count: items.count) {
      ends[turned] = (from: ends[turned].into, into: ends[turned].from)
      placed.turned.insert(plain[turned].link)
    }
    var pairs: Set<[Int]> = []
    let lengths = ends.indices.map { index -> Int in
      let repeated = !pairs.insert([ends[index].from, ends[index].into]).inserted
      return repeated || plain[index].label.width > 0 ? 2 : 1
    }
    let ranks = Self.ranks(ends, lengths: lengths, count: items.count)
    var cells = items.map { item in
      Cell(item: index[item.id], main: vertical ? item.size.height : item.size.width + item.room,
           cross: vertical ? item.size.width + item.room : item.size.height)
    }
    var layers = Array(repeating: [Int](), count: (ranks.max() ?? 0) + 1)
    for (item, rank) in ranks.enumerated() { layers[rank].append(item) }
    var chains: [[Int]] = []
    for (order, end) in ends.enumerated() {
      var chain = [end.from]
      let first = ranks[end.from], last = ranks[end.into]
      for rank in first + 1..<max(first + 1, last) {
        let words = rank == (first + last) / 2 ? plain[order].label : .zero
        cells.append(Cell(item: nil, main: vertical ? words.height : words.width,
                          cross: vertical ? words.width : words.height))
        layers[rank].append(cells.count - 1)
        chain.append(cells.count - 1)
      }
      chain.append(end.into)
      for (before, after) in zip(chain, chain.dropFirst()) {
        cells[before].after.append(after)
        cells[after].before.append(before)
      }
      chains.append(chain)
    }
    layers = Self.ordered(layers, cells: cells)
    Self.spread(layers, cells: &cells)
    let starts = Self.starts(layers, cells: cells)
    finish(&placed, cells: cells, layers: layers, starts: starts, chains: zip(plain, chains).map { ($0, $1) })
    return placed
  }

  /// Turns layers and centres into rectangles, with the first one at zero.
  private func finish(
    _ placed: inout Placed, cells: [Cell], layers: [[Int]], starts: [CGFloat], chains: [(Edge, [Int])]
  ) {
    var layerOf = Array(repeating: 0, count: cells.count)
    for (rank, layer) in layers.enumerated() { for cell in layer { layerOf[cell] = rank } }
    let depth = layers.map { layer in layer.map { cells[$0].main }.max() ?? 0 }
    let length = (starts.last ?? 0) + (depth.last ?? 0)
    let left = cells.map { $0.center - $0.cross / 2 }.min() ?? 0
    let right = cells.map { $0.center + $0.cross / 2 }.max() ?? 0
    placed.size = vertical ? CGSize(width: right - left, height: length) : CGSize(width: length, height: right - left)
    func point(_ main: CGFloat, _ cross: CGFloat) -> CGPoint {
      let along = direction == .upward || direction == .leftward ? length - main : main
      return vertical ? CGPoint(x: cross - left, y: along) : CGPoint(x: along, y: cross - left)
    }
    for (cell, item) in zip(cells, items) {
      let layer = layerOf[cell.item ?? 0]
      let middle = point(starts[layer] + depth[layer] / 2, cell.center)
      placed.rects[item.id] = CGRect(x: middle.x - item.size.width / 2, y: middle.y - item.size.height / 2,
                                     width: item.size.width, height: item.size.height)
    }
    for (edge, chain) in chains {
      var bends: [(CGPoint, CGPoint)] = []
      for cell in chain.dropFirst().dropLast() {
        let layer = layerOf[cell]
        let center = cells[cell].center
        bends.append((point(starts[layer], center), point(starts[layer] + depth[layer], center)))
        if cells[cell].cross > 0 {
          let middle = point(starts[layer] + depth[layer] / 2, center)
          placed.labels[edge.link] = CGRect(
            x: middle.x - edge.label.width / 2, y: middle.y - edge.label.height / 2,
            width: edge.label.width, height: edge.label.height)
        }
      }
      placed.bends[edge.link] = bends
    }
  }

  /// The curve of one arrow between two boxes, which may stand inside the boxes this level placed.
  func route(_ edge: Edge, from: CGRect, to into: CGRect, placed: Placed) -> DiagramLayout.Route {
    let turned = placed.turned.contains(edge.link)
    let first = turned ? into : from, last = turned ? from : into
    var stops = [side(first, leaving: true)]
    for bend in placed.bends[edge.link] ?? [] { stops += [bend.0, bend.1] }
    stops.append(side(last, leaving: false))
    if turned { stops.reverse() }
    var points = [stops[0]]
    for (start, end) in zip(stops, stops.dropFirst()) {
      if vertical {
        let middle = (start.y + end.y) / 2
        points += [CGPoint(x: start.x, y: middle), CGPoint(x: end.x, y: middle), end]
      } else {
        let middle = (start.x + end.x) / 2
        points += [CGPoint(x: middle, y: start.y), CGPoint(x: middle, y: end.y), end]
      }
    }
    return DiagramLayout.Route(link: edge.link, points: points, label: placed.labels[edge.link])
  }

  private func side(_ rect: CGRect, leaving: Bool) -> CGPoint {
    switch direction {
    case .downward: return CGPoint(x: rect.midX, y: leaving ? rect.maxY : rect.minY)
    case .upward: return CGPoint(x: rect.midX, y: leaving ? rect.minY : rect.maxY)
    case .rightward: return CGPoint(x: leaving ? rect.maxX : rect.minX, y: rect.midY)
    case .leftward: return CGPoint(x: leaving ? rect.minX : rect.maxX, y: rect.midY)
    }
  }
}
