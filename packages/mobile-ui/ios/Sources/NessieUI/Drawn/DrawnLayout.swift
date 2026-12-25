import CoreGraphics

/// What only the platform knows: how much room words take, and how large a picture is.
protocol DrawnRuler {
  /// Words set in lines no wider than `width`, or in one line.
  func words(_ box: DrawnBox, width: CGFloat?) -> (size: CGSize, baseline: CGFloat)
  /// The widest word, which no line can break.
  func longestWord(_ box: DrawnBox) -> CGFloat
  func picture(_ key: String) -> CGSize?
}

/// Lays a page out as a browser would: blocks under each other, rows, columns, grids and lines of mixed content.
/// Nothing here draws or knows the screen.
struct DrawnLayout {
  let ruler: DrawnRuler

  // MARK: How wide content wants to be

  /// The width of the border box: as narrow as its content allows, or as wide as it likes.
  func wanted(_ place: DrawnPlace, narrow: Bool) -> CGFloat {
    if let known = narrow ? place.narrowest : place.widest { return known }
    let own = place.across(place.box.width, nil) ?? content(place, narrow: narrow) + place.chrome(nil).across
    let value = place.clampedAcross(own, nil)
    if narrow { place.narrowest = value } else { place.widest = value }
    return value
  }

  /// How narrow a row may make this box: what is in it counts, not the width the box asks for.
  func narrowed(_ place: DrawnPlace) -> CGFloat { content(place, narrow: true) + place.chrome(nil).across }

  /// How narrow a grid may make this box: a least width of its own counts, and what hides its overflow has none.
  func least(_ place: DrawnPlace) -> CGFloat {
    guard place.across(place.box.width, nil) == nil else { return wanted(place, narrow: true) }
    if let own = place.across(place.box.minWidth, nil) { return own }
    return place.box.clips == true ? 0 : wanted(place, narrow: true)
  }

  /// A picture that is a part of what is around it, or no wider than that, never makes it wider.
  private static func yields(_ box: DrawnBox) -> Bool {
    [box.width, box.maxWidth].contains { $0 != nil && $0?.value(of: nil) == nil }
  }

  private func content(_ place: DrawnPlace, narrow: Bool) -> CGFloat {
    let box = place.box
    if place.isLeaf {
      guard box.runs != nil else { return narrow && Self.yields(box) ? 0 : natural(place)?.width ?? 0 }
      return narrow && box.single != true ? ruler.longestWord(box) : ruler.words(box, width: nil).size.width
    }
    let widths = place.flow.map { wanted($0, narrow: narrow) + $0.margins(nil).across }
    let gap = box.gaps?.last ?? 0
    let between = gap * CGFloat(max(0, widths.count - 1))
    switch box.layout {
    case .row where !narrow || box.wrap != true: return widths.reduce(0, +) + between
    case .line where !narrow: return widths.reduce(0, +)
    case .grid: return gridWanted(place, narrow: narrow)
    default: return widths.max() ?? 0
    }
  }

  /// The size of a picture or a drawing before anybody asks for another.
  func natural(_ place: DrawnPlace) -> CGSize? {
    if let vector = place.vector { return vector.size }
    guard let picture = place.box.picture else { return nil }
    let read = ruler.picture(picture.key)
    let shape = read.map { $0.height / max(1, $0.width) }
    switch (picture.width, picture.height) {
    case (let width?, let height?): return CGSize(width: width, height: height)
    case (let width?, nil): return CGSize(width: width, height: width * (shape ?? 0.6))
    case (nil, let height?): return CGSize(width: height / max(0.01, shape ?? 0.6), height: height)
    default: return read
    }
  }

  // MARK: One box

  /// The width of a box in a column of this width: what it asks for, its content's, or all of it.
  func width(_ place: DrawnPlace, in whole: CGFloat, stretches: Bool = true) -> CGFloat {
    let box = place.box
    let room = whole - place.margins(whole).across
    if let asked = place.across(box.width, whole) { return place.clampedAcross(asked, whole) }
    let shrinks = box.fit == true || !stretches || box.picture != nil || place.vector != nil
    if let ratio = box.ratio, shrinks, let height = box.height?.value(of: nil) {
      return place.clampedAcross(height * ratio, whole)
    }
    guard shrinks else { return place.clampedAcross(max(0, room), whole) }
    let least = min(wanted(place, narrow: true), wanted(place, narrow: false))
    return place.clampedAcross(min(wanted(place, narrow: false), max(room, least)), whole)
  }

  /// A height the box asks for, or nil when its content decides. `room` is the height around it, when it is known.
  func height(_ place: DrawnPlace, width: CGFloat, room: CGFloat?, whole: CGFloat) -> CGFloat? {
    if let asked = place.down(place.box.height, room, padding: whole) {
      return place.clampedDown(asked, room, padding: whole)
    }
    if let ratio = place.box.ratio, ratio > 0 {
      return place.clampedDown(width / ratio, room, padding: whole)
    }
    if place.box.picture != nil || place.vector != nil, let size = natural(place), size.width > 0 {
      let chrome = place.chrome(whole)
      let inner = max(0, width - chrome.across)
      let stretch = place.box.drawing?.stretch == true
      return place.clampedDown(
        (stretch ? size.height : inner * size.height / size.width) + chrome.down, room, padding: whole)
    }
    return nil
  }

  /// How tall the box is at this width when only its content decides.
  func tall(_ place: DrawnPlace, width: CGFloat, whole: CGFloat) -> CGFloat {
    if let known = place.heights[width] {
      place.baseline = known.baseline
      return known.height
    }
    settle(place, width: width, height: nil, whole: whole)
    place.heights[width] = (place.size.height, place.baseline)
    return place.size.height
  }

  /// Gives a box its size and its children their places in it.
  func settle(_ place: DrawnPlace, width: CGFloat, height: CGFloat?, whole: CGFloat) {
    if let done = place.settled, done.width == width, done.height == height { return }
    place.settled = (width, height)
    let chrome = place.chrome(whole)
    let inner = max(0, width - chrome.across)
    let room = height.map { max(0, $0 - chrome.down) }
    let least = max(0, (place.down(place.box.minHeight, nil, padding: whole) ?? 0) - chrome.down)
    let origin = CGPoint(x: chrome.left, y: chrome.top)
    place.baseline = nil
    var used: CGFloat = 0
    if place.isLeaf {
      if place.box.runs != nil {
        let words = ruler.words(place.box, width: inner)
        used = words.size.height
        place.baseline = chrome.top + words.baseline
      }
    } else {
      switch place.box.layout {
      case .row: used = row(place, inner: inner, room: room, least: least)
      case .column: used = column(place, inner: inner, room: room, least: least)
      case .grid: used = grid(place, inner: inner, room: room, least: least)
      case .line: used = line(place, inner: inner)
      default: used = block(place, inner: inner, room: room)
      }
      for child in place.flow {
        child.origin.x += origin.x
        child.origin.y += origin.y
      }
      place.baseline = place.flow.lazy.compactMap { child in child.baseline.map { child.origin.y + $0 } }.first
    }
    let own = height ?? place.clampedDown(used + chrome.down, nil, padding: whole)
    place.size = CGSize(width: width, height: own)
  }

  // MARK: Blocks and lines

  private func block(_ place: DrawnPlace, inner: CGFloat, room: CGFloat?) -> CGFloat {
    var bottom: CGFloat = 0
    var pending: CGFloat = 0
    for child in place.flow {
      let margin = child.margins(inner)
      let across = width(child, in: inner)
      settle(child, width: across, height: height(child, width: across, room: room, whole: inner), whole: inner)
      let spare = max(0, inner - across - margin.across)
      var left = margin.left
      if child.springs(3) { left += child.springs(1) ? spare / 2 : spare }
      bottom += Self.collapsed(pending, margin.top)
      child.origin = CGPoint(x: left, y: bottom)
      bottom += child.size.height
      pending = margin.bottom
    }
    return max(0, bottom + pending)
  }

  /// Two margins that meet are one: the larger, or their sum when one of them pulls.
  static func collapsed(_ above: CGFloat, _ below: CGFloat) -> CGFloat {
    if above >= 0, below >= 0 { return max(above, below) }
    if above < 0, below < 0 { return min(above, below) }
    return above + below
  }

  /// Words and boxes that share lines, as in a paragraph with a badge in it.
  private func line(_ place: DrawnPlace, inner: CGFloat) -> CGFloat {
    var bottom: CGFloat = 0
    var row: [DrawnPlace] = []
    var used: CGFloat = 0
    func finish() {
      guard !row.isEmpty else { return }
      let last = row.last?.margins(inner).right ?? 0
      var left = max(0, inner - used + last)
      left = place.box.justify == .center ? left / 2 : place.box.justify == .end ? left : 0
      let reach = Self.measures(row, inner)
      let height = max(place.box.line ?? 0, reach.above + reach.below)
      let extra = (height - reach.above - reach.below) / 2
      for child in row {
        let margin = child.margins(inner)
        let own = child.size.height + margin.down
        let top: CGFloat
        switch child.box.stand {
        case .start: top = 0
        case .center: top = (height - own) / 2
        case .end: top = height - own
        default: top = extra + reach.above - (margin.top + (child.baseline ?? child.size.height + margin.bottom))
        }
        child.origin = CGPoint(x: left + margin.left, y: bottom + top + margin.top)
        left += child.size.width + margin.across
      }
      bottom += height
      row = []
      used = 0
    }
    for child in place.flow {
      let margin = child.margins(inner)
      let across = width(child, in: inner, stretches: false)
      settle(child, width: across, height: height(child, width: across, room: nil, whole: inner), whole: inner)
      if used + margin.left + across > inner + 0.5 { finish() }
      row.append(child)
      used += across + margin.across
      if child.box.breaks == true { finish() }
    }
    finish()
    return bottom
  }

  /// How far a line reaches above and below the letters' own line.
  static func measures(_ row: [DrawnPlace], _ whole: CGFloat) -> (above: CGFloat, below: CGFloat) {
    var above: CGFloat = 0
    var below: CGFloat = 0
    var other: CGFloat = 0
    for child in row {
      let margin = child.margins(whole)
      let own = child.size.height + margin.down
      guard child.box.stand == nil || child.box.stand == .baseline else {
        other = max(other, own)
        continue
      }
      let rise = margin.top + (child.baseline ?? child.size.height + margin.bottom)
      above = max(above, rise)
      below = max(below, own - rise)
    }
    // A box that stands on its own only makes the line taller, evenly.
    let extra = max(0, other - above - below) / 2
    return (above + extra, below + extra)
  }
}
