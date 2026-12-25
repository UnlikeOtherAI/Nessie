import CoreGraphics

/// The steps of a layered layout: break circles, choose layers, order each layer, then line the layers up.
extension DiagramGraph {
  typealias Ends = (from: Int, into: Int)

  /// The arrows that would close a circle, found by walking from the first box on.
  static func turned(_ ends: [Ends], count: Int) -> [Int] {
    var leaving = Array(repeating: [Int](), count: count)
    for (index, end) in ends.enumerated() { leaving[end.from].append(index) }
    var state = Array(repeating: 0, count: count)
    var found: [Int] = []
    for root in 0..<count where state[root] == 0 {
      // Its own stack, so a long chain cannot run out of the thread's.
      var stack = [(item: root, next: 0)]
      state[root] = 1
      while let top = stack.last {
        guard top.next < leaving[top.item].count else {
          state[top.item] = 2
          stack.removeLast()
          continue
        }
        stack[stack.count - 1].next += 1
        let edge = leaving[top.item][top.next]
        let into = ends[edge].into
        if state[into] == 1 {
          found.append(edge)
        } else if state[into] == 0 {
          state[into] = 1
          stack.append((item: into, next: 0))
        }
      }
    }
    return found
  }

  /// Each box as early as its arrows allow; a box no arrow reaches stands just before the first it points at.
  /// Boxes with no arrow at all follow in rows.
  static func ranks(_ ends: [Ends], lengths: [Int], count: Int) -> [Int] {
    var ranks = Array(repeating: 0, count: count)
    var waiting = Array(repeating: 0, count: count)
    var leaving = Array(repeating: [Int](), count: count)
    for (index, end) in ends.enumerated() {
      waiting[end.into] += 1
      leaving[end.from].append(index)
    }
    let sources = (0..<count).filter { waiting[$0] == 0 }
    var ready = sources
    var next = 0
    while next < ready.count {
      let item = ready[next]
      next += 1
      for edge in leaving[item] {
        let into = ends[edge].into
        ranks[into] = max(ranks[into], ranks[item] + lengths[edge])
        waiting[into] -= 1
        if waiting[into] == 0 { ready.append(into) }
      }
    }
    for item in sources where !leaving[item].isEmpty {
      ranks[item] = leaving[item].map { ranks[ends[$0].into] - lengths[$0] }.min() ?? 0
    }
    let alone = sources.filter { leaving[$0].isEmpty }
    let first = alone.count == count ? 0 : (ranks.max() ?? 0) + 1
    for (index, item) in alone.enumerated() { ranks[item] = first + index / perRow }
    return ranks
  }

  /// Moves each cell towards the middle of the ones it is joined to and keeps the order with the fewest crossings.
  static func ordered(_ layers: [[Int]], cells: [Cell]) -> [[Int]] {
    var best = layers
    var fewest = crossings(layers, cells: cells)
    var current = layers
    for pass in 0..<8 where fewest > 0 {
      let down = pass.isMultiple(of: 2)
      let order = down ? Array(current.indices.dropFirst()) : current.indices.dropLast().reversed()
      for rank in order {
        let near = Dictionary(uniqueKeysWithValues: current[rank + (down ? -1 : 1)].enumerated().map { ($1, $0) })
        let row = current[rank]
        let keys = row.enumerated().map { place, cell -> CGFloat in
          let joined = (down ? cells[cell].before : cells[cell].after).compactMap { near[$0] }
          return joined.isEmpty ? CGFloat(place) : CGFloat(joined.reduce(0, +)) / CGFloat(joined.count)
        }
        current[rank] = row.indices.sorted { (keys[$0], $0) < (keys[$1], $1) }.map { row[$0] }
      }
      let count = crossings(current, cells: cells)
      if count < fewest {
        fewest = count
        best = current
      }
    }
    return best
  }

  static func crossings(_ layers: [[Int]], cells: [Cell]) -> Int {
    var total = 0
    for (upper, lower) in zip(layers, layers.dropFirst()) {
      let place = Dictionary(uniqueKeysWithValues: lower.enumerated().map { ($1, $0) })
      var seen: [Int] = []
      for cell in upper {
        let targets = cells[cell].after.compactMap { place[$0] }
        for target in targets { total += seen.reduce(0) { $0 + ($1 > target ? 1 : 0) } }
        seen += targets
      }
    }
    return total
  }

  /// Lines each layer up with its neighbours, down and up a few times, never closer than the gaps allow.
  static func spread(_ layers: [[Int]], cells: inout [Cell]) {
    for layer in layers { settle(layer, wanted: layer.map { _ in 0 }, cells: &cells) }
    for pass in 0..<10 {
      let down = pass.isMultiple(of: 2)
      for layer in down ? layers : layers.reversed() {
        let wanted = layer.map { cell -> CGFloat in
          let near = pass > 7 ? cells[cell].before + cells[cell].after
            : down ? cells[cell].before : cells[cell].after
          guard !near.isEmpty else { return cells[cell].center }
          return near.reduce(0) { $0 + cells[$1].center } / CGFloat(near.count)
        }
        settle(layer, wanted: wanted, cells: &cells)
      }
    }
  }

  /// The places closest to the wanted ones that keep the order and the gaps: neighbours that push each other
  /// share the average of what they want.
  private static func settle(_ layer: [Int], wanted: [CGFloat], cells: inout [Cell]) {
    var offsets: [CGFloat] = []
    var reach: CGFloat = 0
    for (place, cell) in layer.enumerated() {
      if place > 0 {
        let previous = cells[layer[place - 1]]
        let gap = previous.item != nil && cells[cell].item != nil ? itemGap : bendGap
        reach += (previous.cross + cells[cell].cross) / 2 + gap
      }
      offsets.append(reach)
    }
    var blocks: [(sum: CGFloat, count: Int)] = []
    for place in layer.indices {
      blocks.append((wanted[place] - offsets[place], 1))
      while blocks.count > 1 {
        let last = blocks[blocks.count - 1], previous = blocks[blocks.count - 2]
        guard previous.sum / CGFloat(previous.count) > last.sum / CGFloat(last.count) else { break }
        blocks.removeLast(2)
        blocks.append((previous.sum + last.sum, previous.count + last.count))
      }
    }
    var place = 0
    for block in blocks {
      for _ in 0..<block.count {
        cells[layer[place]].center = block.sum / CGFloat(block.count) + offsets[place]
        place += 1
      }
    }
  }

  /// Where each layer starts. A layer that holds only bends or words needs half the room on either side.
  static func starts(_ layers: [[Int]], cells: [Cell]) -> [CGFloat] {
    var starts: [CGFloat] = []
    var reach: CGFloat = 0
    for (rank, layer) in layers.enumerated() {
      if rank > 0 {
        let boxes = [layers[rank - 1], layer].allSatisfy { $0.contains { cells[$0].item != nil } }
        reach += boxes ? layerGap : layerGap / 2
      }
      starts.append(reach)
      reach += layer.map { cells[$0].main }.max() ?? 0
    }
    return starts
  }
}
