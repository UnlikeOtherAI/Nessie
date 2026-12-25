import CoreGraphics

/// One box along a row or a column while the room is shared out.
struct DrawnShare {
  let place: DrawnPlace
  let margin: DrawnInsets
  /// What it starts from, and the least and most it may become.
  var base: CGFloat
  var least: CGFloat
  var most: CGFloat
  var size: CGFloat

  var asked: CGFloat { max(least, min(most, base)) }

  /// Shares `room` out by the boxes' own wishes to grow or shrink, none beyond its least or most.
  static func spread(_ items: inout [DrawnShare], room: CGFloat) {
    for index in items.indices { items[index].size = items[index].asked }
    let growing = items.reduce(0) { $0 + $1.asked } < room
    func factor(_ item: DrawnShare) -> CGFloat {
      growing ? item.place.box.grow ?? 0 : (item.place.box.shrink ?? 1) * item.base
    }
    var open = Set(items.indices.filter {
      factor(items[$0]) > 0 && (growing ? items[$0].base <= items[$0].asked : items[$0].base >= items[$0].asked)
    })
    while !open.isEmpty {
      let taken = items.indices.reduce(0) { $0 + (open.contains($1) ? items[$1].base : items[$1].size) }
      let total = open.reduce(0) { $0 + factor(items[$1]) }
      guard total > 0 else { return }
      // Less than one whole share leaves room over.
      let free = (room - taken) * (growing ? min(1, total) : 1)
      var bent: CGFloat = 0
      var low: Set<Int> = []
      var high: Set<Int> = []
      for index in open {
        let item = items[index]
        let aim = item.base + free * factor(item) / total
        let value = max(item.least, min(item.most, aim))
        items[index].size = value
        bent += value - aim
        if value > aim { low.insert(index) } else if value < aim { high.insert(index) }
      }
      if abs(bent) < 0.01 { return }
      open.subtract(bent > 0 ? low : high)
    }
  }
}

extension DrawnLayout {
  // MARK: Rows

  /// Returns the height of the content.
  func row(_ place: DrawnPlace, inner: CGFloat, room: CGFloat?, least: CGFloat) -> CGFloat {
    let box = place.box
    let gap = box.gaps?.last ?? 0
    let children = box.reversed == true ? place.flow.reversed() : place.flow
    let items = children.map { child -> DrawnShare in
      let wide = wanted(child, narrow: false)
      let asked = child.across(child.box.width, inner)
      let base = child.across(child.box.basis, inner) ?? asked ?? wide
      let floor = child.across(child.box.minWidth, inner)
        ?? (child.box.clips == true ? 0 : min(narrowed(child), asked ?? .infinity))
      let most = child.across(child.box.maxWidth, inner) ?? .infinity
      return DrawnShare(place: child, margin: child.margins(inner), base: base, least: min(floor, most),
                        most: most, size: base)
    }
    var lines: [[DrawnShare]] = [[]]
    var used: CGFloat = 0
    for item in items {
      let own = item.asked + item.margin.across
      if box.wrap == true, let last = lines.last, !last.isEmpty, used + own > inner + 0.01 {
        lines.append([])
        used = 0
      }
      lines[lines.count - 1].append(item)
      used += own + gap
    }
    var bottom: CGFloat = 0
    for index in lines.indices where !lines[index].isEmpty {
      let one = lines.count == 1
      let across = lines[index].reduce(0) { $0 + $1.margin.across } + gap * CGFloat(lines[index].count - 1)
      DrawnShare.spread(&lines[index], room: inner - across)
      bottom += (index > 0 ? box.gaps?.first ?? 0 : 0)
      bottom += rowLine(place, lines[index], top: bottom, inner: inner, room: one ? room : nil,
                        least: one ? least : 0)
    }
    return bottom
  }

  /// Stands one line of a row and returns how tall it is.
  private func rowLine( // swiftlint:disable:this function_parameter_count
    _ place: DrawnPlace, _ line: [DrawnShare], top: CGFloat, inner: CGFloat, room: CGFloat?, least: CGFloat
  ) -> CGFloat {
    var tallest: CGFloat = 0
    var asked: [CGFloat?] = []
    var base: [DrawnPlace] = []
    for item in line {
      let child = item.place
      let own = height(child, width: item.size, room: room, whole: inner)
      asked.append(own)
      tallest = max(tallest, (own ?? tall(child, width: item.size, whole: inner)) + item.margin.down)
      if stand(child, in: place) == .baseline {
        settle(child, width: item.size, height: own, whole: inner)
        base.append(child)
      }
    }
    let measures = Self.measures(base, inner)
    let depth = room ?? max(least, tallest, measures.above + measures.below)
    let sizes = line.reduce(0) { $0 + $1.size + $1.margin.across }
    let starts = Self.starts(place, line, free: inner - sizes, sides: (3, 1))
    var left: CGFloat = 0
    for (index, item) in line.enumerated() {
      let child = item.place
      let margin = item.margin
      let stand = self.stand(child, in: place)
      let free = depth - margin.down
      var own = asked[index]
      if own == nil, stand == .stretch, !child.springs(0), !child.springs(2) {
        own = child.clampedDown(max(0, free), room, padding: inner)
      }
      settle(child, width: item.size, height: own, whole: inner)
      let spare = free - child.size.height
      var down = margin.top
      if child.springs(0) || child.springs(2) {
        down += child.springs(0) ? max(0, spare) / (child.springs(2) ? 2 : 1) : 0
      } else {
        switch stand {
        case .center: down += spare / 2
        case .end: down += spare
        case .baseline: down += measures.above - margin.top - (child.baseline ?? child.size.height + margin.bottom)
        default: break
        }
      }
      left += starts[index] + margin.left
      child.origin = CGPoint(x: left, y: top + down)
      left += child.size.width + margin.right
    }
    return depth
  }

  private func stand(_ child: DrawnPlace, in place: DrawnPlace) -> DrawnAlign {
    child.box.stand ?? place.box.align ?? .stretch
  }

  /// The room before each box: gaps, what `justify` shares out, and what its springing margins take.
  static func starts(
    _ place: DrawnPlace, _ line: [DrawnShare], free: CGFloat, sides: (before: Int, after: Int)
  ) -> [CGFloat] {
    let box = place.box
    let count = CGFloat(line.count)
    let gap = (sides.before == 3 ? box.gaps?.last : box.gaps?.first) ?? 0
    let left = free - gap * (count - 1)
    let springs = line.reduce(0) { sum, item in
      sum + (item.place.springs(sides.before) ? 1 : 0) + (item.place.springs(sides.after) ? 1 : 0)
    }
    if springs > 0, left > 0 {
      let each = left / CGFloat(springs)
      var carried: CGFloat = 0
      return line.enumerated().map { index, item in
        let before = carried + (item.place.springs(sides.before) ? each : 0) + (index > 0 ? gap : 0)
        carried = item.place.springs(sides.after) ? each : 0
        return before
      }
    }
    var first: CGFloat = 0
    var between = gap
    var justify = box.justify ?? .start
    if box.reversed == true { justify = justify == .start ? .end : justify == .end ? .start : justify }
    switch justify {
    case .start: break
    case .center: first = left / 2
    case .end: first = left
    case .between: if count > 1, left > 0 { between += left / (count - 1) }
    case .around:
      first = max(0, left) / count / 2
      between += max(0, left) / count
    case .evenly:
      first = max(0, left) / (count + 1)
      between += first
    }
    return line.indices.map { $0 == 0 ? first : between }
  }

  // MARK: Columns

  func column(_ place: DrawnPlace, inner: CGFloat, room: CGFloat?, least: CGFloat) -> CGFloat {
    let gap = place.box.gaps?.first ?? 0
    let children = place.box.reversed == true ? place.flow.reversed() : place.flow
    var widths: [CGFloat] = []
    var items = children.map { child -> DrawnShare in
      let fills = stand(child, in: place) == .stretch && !child.springs(1) && !child.springs(3)
      let across = width(child, in: inner, stretches: fills)
      widths.append(across)
      let asked = height(child, width: across, room: room, whole: inner)
      let content = asked ?? tall(child, width: across, whole: inner)
      // A part of a height nobody knows is as good as none.
      let basis = room == nil ? nil : child.down(child.box.basis, room, padding: inner)
      // What is in a box holds it open, not the height it asks for.
      let held = asked == nil || room == nil ? content : min(content, tall(child, width: across, whole: inner))
      let floor = child.down(child.box.minHeight, room, padding: inner) ?? (child.box.clips == true ? 0 : held)
      let most = child.down(child.box.maxHeight, room, padding: inner) ?? .infinity
      return DrawnShare(place: child, margin: child.margins(inner), base: basis ?? content, least: min(floor, most),
                        most: most, size: content)
    }
    let around = items.reduce(0) { $0 + $1.margin.down } + gap * CGFloat(max(0, items.count - 1))
    let sum = items.reduce(0) { $0 + $1.asked } + around
    let whole = room ?? max(least, sum)
    DrawnShare.spread(&items, room: whole - around)
    let free = whole - items.reduce(0) { $0 + $1.size + $1.margin.down }
    let starts = Self.starts(place, items, free: free, sides: (0, 2))
    var bottom: CGFloat = 0
    for (index, item) in items.enumerated() {
      let child = item.place
      let across = widths[index]
      let asked = height(child, width: across, room: room, whole: inner)
      let same = asked == nil && abs(tall(child, width: across, whole: inner) - item.size) < 0.01
      settle(child, width: across, height: same ? nil : item.size, whole: inner)
      let spare = inner - across - item.margin.across
      var left = item.margin.left
      if child.springs(3) || child.springs(1) {
        left += child.springs(3) ? max(0, spare) / (child.springs(1) ? 2 : 1) : 0
      } else {
        switch stand(child, in: place) {
        case .center: left += spare / 2
        case .end: left += spare
        default: break
        }
      }
      bottom += starts[index] + item.margin.top
      child.origin = CGPoint(x: left, y: bottom)
      bottom += item.size + item.margin.bottom
    }
    return max(bottom, room == nil ? sum : 0)
  }
}
