import CoreGraphics
import Foundation

/// Turns the elements of a file into what is drawn. What it has no way to draw it leaves out and says so.
final class VectorBuilder {
  static let itemLimit = 20_000
  private static let silent: Set<String> = [
    "defs", "style", "title", "desc", "metadata", "linearGradient", "radialGradient", "clipPath", "symbol", "marker",
    "mask", "pattern", "filter"
  ]

  let named: [String: VectorElement]
  let sheet: VectorSheet
  private(set) var isComplete: Bool
  private var room = CGSize(width: 100, height: 100)
  private var using: Set<String> = []
  private var count = 0

  init(_ tree: VectorTree) {
    named = tree.named
    sheet = VectorSheet(tree.sheets)
    isComplete = sheet.isComplete
  }

  func incomplete() { isComplete = false }

  /// The whole drawing, in the units of `box`.
  func drawing(_ root: VectorElement, box: CGRect) -> [VectorItem] {
    room = box.size
    let style = VectorStyle(root, in: sheet, under: VectorStyle())
    return wrapped(children(root, style), root, style, transform: .identity)
  }

  private func children(_ element: VectorElement, _ style: VectorStyle) -> [VectorItem] {
    element.elements.flatMap { items($0, under: style) }
  }

  private func items(_ element: VectorElement, under parent: VectorStyle) -> [VectorItem] {
    guard !Self.silent.contains(element.name) else { return [] }
    count += 1
    guard count <= Self.itemLimit else {
      isComplete = false
      return []
    }
    let style = VectorStyle(element, in: sheet, under: parent)
    guard style["display"] != "none" else { return [] }
    let transform = style["transform"].map(VectorTransform.read) ?? .identity
    return wrapped(drawn(element, style), element, style, transform: transform)
  }

  private func drawn(_ element: VectorElement, _ style: VectorStyle) -> [VectorItem] {
    switch element.name {
    case "g", "a": return children(element, style)
    case "switch": return element.elements.first.map { items($0, under: style) } ?? []
    case "svg": return nested(element, element, style)
    case "use": return use(element, style)
    case "text": return shown(style, words(element, style))
    case "image": return shown(style, picture(element))
    default:
      guard let path = outline(element, style) else {
        isComplete = false
        return []
      }
      let pointed = ["path", "line", "polyline", "polygon"].contains(element.name)
      return shown(style, shape(path, style, pointed: pointed))
    }
  }

  private func shown(_ style: VectorStyle, _ items: [VectorItem]) -> [VectorItem] {
    ["hidden", "collapse"].contains(style["visibility"]) ? [] : items
  }

  /// The items in a group of their own when the element moves, fades or cuts them.
  private func wrapped(
    _ items: [VectorItem], _ element: VectorElement, _ style: VectorStyle, transform: CGAffineTransform
  ) -> [VectorItem] {
    guard !items.isEmpty else { return [] }
    if let mask = style["mask"], mask != "none" { isComplete = false }
    if let filter = style["filter"], filter != "none" { isComplete = false }
    let opacity = min(1, max(0, style.number("opacity", 1)))
    let clip = style.reference("clip-path").flatMap(clip)
    if transform.isIdentity, opacity == 1, clip == nil { return items }
    return [.group(VectorGroup(transform: transform, opacity: opacity, clip: clip, items: items))]
  }

  // MARK: References

  private func use(_ element: VectorElement, _ style: VectorStyle) -> [VectorItem] {
    guard let link = element.link, link.hasPrefix("#"), let target = named[String(link.dropFirst())] else {
      isComplete = false
      return []
    }
    return following(String(link.dropFirst())) { () -> [VectorItem] in
      let items = target.name == "symbol" || target.name == "svg"
        ? nested(target, element, VectorStyle(target, in: sheet, under: style)) : self.items(target, under: style)
      let place = CGAffineTransform(
        translationX: length(element, "x", room.width), y: length(element, "y", room.height))
      // A symbol already stands where the reference puts it.
      if place.isIdentity || target.name == "symbol" || target.name == "svg" { return items }
      return [.group(VectorGroup(transform: place, items: items))]
    } ?? []
  }

  /// Follows a reference once: a drawing that names itself would never end.
  private func following<Found>(_ id: String, _ read: () -> Found) -> Found? {
    guard !using.contains(id) else {
      isComplete = false
      return nil
    }
    using.insert(id)
    defer { using.remove(id) }
    return read()
  }

  /// A page inside the page: its own units, cut at its own edge.
  private func nested(_ element: VectorElement, _ place: VectorElement, _ style: VectorStyle) -> [VectorItem] {
    let outer = room
    let frame = CGRect(
      x: length(place, "x", outer.width), y: length(place, "y", outer.height),
      width: length(place, "width", outer.width, length(element, "width", outer.width, outer.width)),
      height: length(place, "height", outer.height, length(element, "height", outer.height, outer.height)))
    let box = VectorTransform.box(element.attributes["viewBox"]) ?? CGRect(origin: .zero, size: frame.size)
    guard frame.width > 0, frame.height > 0 else { return [] }
    room = box.size
    defer { room = outer }
    let inside = VectorGroup(
      transform: VectorTransform.fit(box, into: frame, element.attributes["preserveAspectRatio"]),
      items: children(element, style))
    let edge = VectorClip(holes: [
      .init(path: .rounded(frame, across: 0, down: 0), transform: .identity, evenOdd: false)
    ])
    return [.group(VectorGroup(clip: edge, items: [.group(inside)]))]
  }

  private func clip(_ id: String) -> VectorClip? {
    guard let element = named[id], element.name == "clipPath" else {
      isComplete = false
      return nil
    }
    let style = VectorStyle(element, in: sheet, under: VectorStyle())
    if style["clip-path"] != nil { isComplete = false }
    let whole = style["transform"].map(VectorTransform.read) ?? .identity
    var clip = VectorClip(boxed: element.attributes["clipPathUnits"] == "objectBoundingBox")
    for child in element.elements {
      var shape = child
      var place = whole
      if child.name == "use", let link = child.link, let target = named[String(link.dropFirst())] {
        shape = target
        place = VectorTransform.read(child.attributes["transform"] ?? "").concatenating(place)
        place = CGAffineTransform(translationX: child.number("x"), y: child.number("y")).concatenating(place)
      }
      let look = VectorStyle(shape, in: sheet, under: style)
      guard let path = outline(shape, look) else {
        isComplete = false
        continue
      }
      let own = look["transform"].map(VectorTransform.read) ?? .identity
      clip.holes.append(.init(path: path, transform: own.concatenating(place), evenOdd: look["clip-rule"] == "evenodd"))
    }
    return clip
  }

  // MARK: Shapes

  func length(_ element: VectorElement, _ key: String, _ whole: CGFloat, _ fallback: CGFloat = 0) -> CGFloat {
    element.attributes[key].flatMap { VectorLength.read($0, of: whole) } ?? fallback
  }

  private func outline(_ element: VectorElement, _ style: VectorStyle) -> NessieVectorPath? {
    let across = room.width
    let down = room.height
    switch element.name {
    case "path": return NessieVectorPath(element.attributes["d"] ?? "")
    case "rect":
      let rect = CGRect(
        x: length(element, "x", across), y: length(element, "y", down),
        width: max(0, length(element, "width", across)), height: max(0, length(element, "height", down)))
      let radiusX = length(element, "rx", across, length(element, "ry", down))
      return .rounded(rect, across: radiusX, down: length(element, "ry", down, radiusX))
    case "circle", "ellipse":
      let whole = ((across * across + down * down) / 2).squareRoot()
      let radius = length(element, "r", whole)
      let radiusX = max(0, element.name == "circle" ? radius : length(element, "rx", across))
      let radiusY = max(0, element.name == "circle" ? radius : length(element, "ry", down))
      return .rounded(
        CGRect(x: length(element, "cx", across) - radiusX, y: length(element, "cy", down) - radiusY,
               width: radiusX * 2, height: radiusY * 2), across: radiusX, down: radiusY)
    case "line":
      return .polygon([
        CGPoint(x: length(element, "x1", across), y: length(element, "y1", down)),
        CGPoint(x: length(element, "x2", across), y: length(element, "y2", down))
      ], closed: false)
    case "polyline", "polygon":
      let numbers = VectorLength.list(element.attributes["points"] ?? "")
      let points = stride(from: 0, to: numbers.count - 1, by: 2).map { CGPoint(x: numbers[$0], y: numbers[$0 + 1]) }
      return .polygon(points, closed: element.name == "polygon")
    default: return nil
    }
  }

  private func shape(_ path: NessieVectorPath, _ style: VectorStyle, pointed: Bool) -> [VectorItem] {
    var line = VectorLine()
    line.width = max(0, style.number("stroke-width", 1, of: room.width))
    line.cap = style["stroke-linecap"] ?? "butt"
    line.join = style["stroke-linejoin"] ?? "miter"
    line.miter = max(1, style.number("stroke-miterlimit", 4))
    line.phase = style.number("stroke-dashoffset", 0)
    let dash = VectorLength.list(style["stroke-dasharray"] ?? "")
    if dash.allSatisfy({ $0 >= 0 }), dash.contains(where: { $0 > 0 }) {
      line.dash = dash.count % 2 == 0 ? dash : dash + dash
    }
    let shape = VectorShape(
      path: path, fill: paint(style, "fill", otherwise: "black"), evenOdd: style["fill-rule"] == "evenodd",
      stroke: line.width > 0 ? paint(style, "stroke", otherwise: "none") : .none, line: line)
    return [.shape(shape)] + (pointed ? markers(path, style, line.width) : [])
  }

  private func paint(_ style: VectorStyle, _ key: String, otherwise: String) -> VectorPaint {
    let words = style[key] ?? otherwise
    let opacity = Double(style.number(key + "-opacity", 1))
    if words == "none" { return .none }
    guard words.hasPrefix("url(") else {
      guard let color = style.color(words) else { return .none }
      return .color(color.faded(opacity))
    }
    if let id = VectorStyle.reference(words), let element = named[id],
      let gradient = VectorGradientReader(builder: self, room: room).read(element) {
      return gradient.stops.isEmpty ? .none : .gradient(gradient.faded(opacity))
    }
    isComplete = false
    // What to paint with when the reference leads nowhere may follow it.
    let rest = words.firstIndex(of: ")").map { words[words.index(after: $0)...] } ?? ""
    return style.color(String(rest)).map { .color($0.faded(opacity)) } ?? .none
  }

  /// The arrow heads and dots at the ends of a line.
  private func markers(_ path: NessieVectorPath, _ style: VectorStyle, _ width: CGFloat) -> [VectorItem] {
    if let middle = style.reference("marker-mid"), named[middle] != nil { isComplete = false }
    let ends = path.ends()
    guard ends.count == 2 else { return [] }
    return zip(["marker-start", "marker-end"], ends).flatMap { key, end -> [VectorItem] in
      guard let id = style.reference(key), let element = named[id], element.name == "marker" else { return [] }
      return following(id) { () -> [VectorItem] in
        let size = CGSize(width: element.number("markerWidth", 3), height: element.number("markerHeight", 3))
        let box = VectorTransform.box(element.attributes["viewBox"]) ?? CGRect(origin: .zero, size: size)
        let fit = VectorTransform.fit(
          box, into: CGRect(origin: .zero, size: size), element.attributes["preserveAspectRatio"])
        let anchor = CGPoint(x: element.number("refX"), y: element.number("refY")).applying(fit)
        let scale = element.attributes["markerUnits"] == "userSpaceOnUse" ? 1 : width
        let orient = element.attributes["orient"] ?? "0"
        var angle = VectorLength.read(orient.replacingOccurrences(of: "deg", with: "")) ?? 0
        if orient.hasPrefix("auto") {
          angle = end.angle + (orient == "auto-start-reverse" && key == "marker-start" ? 180 : 0)
        }
        let place = CGAffineTransform(translationX: end.at.x, y: end.at.y).rotated(by: angle * .pi / 180)
          .scaledBy(x: scale, y: scale).translatedBy(x: -anchor.x, y: -anchor.y)
        let look = VectorStyle(element, in: sheet, under: VectorStyle())
        return [.group(VectorGroup(transform: fit.concatenating(place), items: children(element, look)))]
      } ?? []
    }
  }

  /// A picture that travels inside the file. One that lives elsewhere is not fetched.
  private func picture(_ element: VectorElement) -> [VectorItem] {
    let rect = CGRect(
      x: length(element, "x", room.width), y: length(element, "y", room.height),
      width: length(element, "width", room.width), height: length(element, "height", room.height))
    guard let link = element.link, link.hasPrefix("data:image/"), !link.hasPrefix("data:image/svg"),
      let comma = link.firstIndex(of: ","), link[..<comma].hasSuffix(";base64"),
      let data = Data(base64Encoded: String(link[link.index(after: comma)...]), options: .ignoreUnknownCharacters),
      rect.width > 0, rect.height > 0
    else {
      isComplete = false
      return []
    }
    return [.picture(VectorPicture(data), rect)]
  }

  private func words(_ element: VectorElement, _ style: VectorStyle) -> [VectorItem] {
    var reader = VectorWordsReader(builder: self, room: room)
    reader.read(element, style)
    return reader.words.runs.isEmpty ? [] : [.words(reader.words)]
  }
}
