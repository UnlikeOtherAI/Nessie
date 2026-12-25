import CoreGraphics

/// A page laid out at one width: every box knows where on the page it stands.
struct DrawnScene {
  let size: CGSize
  let root: DrawnPlace
  let layers: [DrawnPlace]

  /// `top` is where the window of the layers starts: the part of a long page a person is looking at.
  init(_ page: DrawnPage, width: CGFloat, top: CGFloat = 0, ruler: DrawnRuler) {
    let layout = DrawnLayout(ruler: ruler)
    let wide = max(1, page.width ?? width)
    let root = DrawnPlace(page.root)
    let own = layout.width(root, in: wide)
    let tall = layout.height(root, width: own, room: page.window, whole: wide)
    layout.settle(root, width: own, height: tall, whole: wide)
    let margin = root.margins(wide)
    let sheet = CGRect(x: 0, y: 0, width: wide, height: root.size.height + margin.down)
    layout.finish(root, at: CGPoint(x: margin.left, y: margin.top), holder: sheet)
    let reach = root.extent
    let window = CGRect(x: 0, y: max(0, top), width: wide, height: page.window ?? sheet.height)
    let layers = (page.layers ?? []).map { layer in
      let place = DrawnPlace(layer.box)
      if let name = layer.beside, let anchor = root.find(name) {
        layout.stand(place, beside: anchor.frame, side: layer.side ?? .bottom, window: window)
      } else {
        layout.arrange(place, holder: window, still: window.origin)
      }
      return place
    }
    self.root = root
    self.layers = layers
    size = CGSize(
      width: max(wide, reach.maxX),
      height: max(sheet.maxY, reach.maxY, page.window ?? 0, layers.isEmpty ? 0 : window.maxY))
  }

  /// What a tap at this point does: the topmost box there that does something. A near miss counts.
  func action(at point: CGPoint, slack: CGFloat, run: (DrawnPlace, CGPoint) -> String?) -> String? {
    for place in layers.reversed() {
      if case .hit(let action) = place.hit(at: point, run: run) { return action }
    }
    if case .hit(let action?) = root.hit(at: point, run: run) { return action }
    guard slack > 0, layers.isEmpty else { return nil }
    var best: (distance: CGFloat, action: String)?
    root.walk { place in
      guard let action = place.box.action else { return }
      let across = max(place.frame.minX - point.x, 0, point.x - place.frame.maxX)
      let down = max(place.frame.minY - point.y, 0, point.y - place.frame.maxY)
      let distance = max(across, down)
      if distance <= slack, distance < best?.distance ?? .infinity { best = (distance, action) }
    }
    return best?.action
  }
}

extension DrawnPlace {
  func find(_ name: String) -> DrawnPlace? {
    if box.id == name { return self }
    for child in children { if let found = child.find(name) { return found } }
    return nil
  }

  func walk(_ visit: (DrawnPlace) -> Void) {
    visit(self)
    children.forEach { $0.walk(visit) }
  }

  /// The topmost box at a point is the one pressed. When it does nothing the box around it is asked, never one that
  /// it covers.
  func hit(at point: CGPoint, run: (DrawnPlace, CGPoint) -> String?) -> DrawnHit {
    guard extent.contains(point), box.clips != true || frame.contains(point) else { return .missed }
    for child in children.reversed() {
      if case .hit(let action) = child.hit(at: point, run: run) { return .hit(action ?? box.action) }
    }
    guard frame.contains(point) else { return .missed }
    if box.runs?.contains(where: { $0.action != nil }) == true, let action = run(self, point) { return .hit(action) }
    return .hit(box.action)
  }
}

enum DrawnHit {
  case missed
  /// What it does, or nothing.
  case hit(String?)
}

extension DrawnLayout {
  /// Gives a box and everything in it their places on the page. `holder` is what boxes out of the flow go by.
  func finish(_ place: DrawnPlace, at origin: CGPoint, holder: CGRect) {
    place.frame = CGRect(origin: origin, size: place.size)
    if let shift = place.box.shift, shift.count == 2 {
      place.frame.origin.x += shift[0].value(of: place.size.width) ?? 0
      place.frame.origin.y += shift[1].value(of: place.size.height) ?? 0
    }
    let frame = place.frame
    let edges = place.edges
    let inside = place.box.holds == true
      ? CGRect(x: frame.minX + edges.left, y: frame.minY + edges.top,
               width: max(0, frame.width - edges.across), height: max(0, frame.height - edges.down))
      : holder
    for child in place.flow {
      finish(child, at: CGPoint(x: frame.minX + child.origin.x, y: frame.minY + child.origin.y), holder: inside)
    }
    let chrome = place.chrome(place.size.width)
    let still = CGPoint(x: frame.minX + chrome.left, y: frame.minY + chrome.top)
    for child in place.apart { arrange(child, holder: inside, still: still) }
    // Later is higher, unless a box says otherwise.
    if place.children.contains(where: { ($0.box.depth ?? 0) != 0 || $0.box.place != nil }) {
      func level(_ child: DrawnPlace) -> Int {
        (child.box.depth ?? 0) * 2 + (child.box.place == nil && child.box.holds != true ? 0 : 1)
      }
      place.children = place.children.enumerated()
        .sorted { (level($0.element), $0.offset) < (level($1.element), $1.offset) }.map(\.element)
    }
    place.extent = place.box.clips == true
      ? frame : place.children.reduce(frame) { $0.union($1.extent) }
  }

  /// Stands a box that is out of the flow against its holder; `still` is where the flow would have put it.
  func arrange(_ place: DrawnPlace, holder: CGRect, still: CGPoint) {
    let sides = place.box.place ?? []
    func side(_ index: Int, _ whole: CGFloat) -> CGFloat? {
      sides.count == 4 ? sides[index]?.value(of: whole) : nil
    }
    let top = side(0, holder.height)
    let right = side(1, holder.width)
    let bottom = side(2, holder.height)
    let left = side(3, holder.width)
    let margin = place.margins(holder.width)
    let across: CGFloat
    if place.box.width == nil, let left, let right, place.box.fit != true {
      across = place.clampedAcross(max(0, holder.width - left - right - margin.across), holder.width)
    } else {
      across = width(place, in: max(0, holder.width - (left ?? 0) - (right ?? 0)), stretches: false)
    }
    let wide = place.across(place.box.width, holder.width).map { place.clampedAcross($0, holder.width) } ?? across
    var asked = height(place, width: wide, room: holder.height, whole: holder.width)
    if asked == nil, let top, let bottom {
      asked = place.clampedDown(
        max(0, holder.height - top - bottom - margin.down), holder.height, padding: holder.width)
    }
    settle(place, width: wide, height: asked, whole: holder.width)
    var origin = still
    let spareAcross = holder.width - (left ?? 0) - (right ?? 0) - wide - margin.across
    let spareDown = holder.height - (top ?? 0) - (bottom ?? 0) - place.size.height - margin.down
    if let left {
      origin.x = holder.minX + left
      if right != nil, place.springs(3) { origin.x += spareAcross / (place.springs(1) ? 2 : 1) }
    } else if let right { origin.x = holder.maxX - right - wide - margin.across }
    if let top {
      origin.y = holder.minY + top
      if bottom != nil, place.springs(0) { origin.y += spareDown / (place.springs(2) ? 2 : 1) }
    } else if let bottom { origin.y = holder.maxY - bottom - place.size.height - margin.down }
    finish(place, at: CGPoint(x: origin.x + margin.left, y: origin.y + margin.top), holder: holder)
  }

  /// Opens a box beside another, on the other side when there is no room, and always inside the window.
  func stand(_ place: DrawnPlace, beside anchor: CGRect, side: DrawnSide, window: CGRect) {
    let gap: CGFloat = 8
    let wide = min(max(width(place, in: window.width - 2 * gap, stretches: false), 0), window.width - 2 * gap)
    settle(place, width: wide, height: height(place, width: wide, room: window.height, whole: window.width),
           whole: window.width)
    let size = place.size
    var left = anchor.minX
    var top = anchor.maxY + gap
    switch side {
    case .top:
      top = anchor.minY - size.height - gap
      if top < window.minY + gap { top = anchor.maxY + gap }
    case .left:
      left = anchor.minX - size.width - gap
      top = anchor.minY
      if left < gap { left = anchor.maxX + gap }
    case .right:
      left = anchor.maxX + gap
      top = anchor.minY
      if left + size.width > window.maxX - gap { left = anchor.minX - size.width - gap }
    case .center:
      left = anchor.midX - size.width / 2
      top = anchor.midY - size.height / 2
    case .bottom:
      if top + size.height > window.maxY - gap { top = anchor.minY - size.height - gap }
    }
    left = max(gap, min(left, max(gap, window.maxX - size.width - gap)))
    top = max(window.minY + gap, min(top, max(window.minY + gap, window.maxY - size.height - gap)))
    finish(place, at: CGPoint(x: left, y: top), holder: window)
  }
}
