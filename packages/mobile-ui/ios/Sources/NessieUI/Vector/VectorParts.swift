import CoreGraphics
import Foundation

/// `transform`, `viewBox` and `preserveAspectRatio`.
enum VectorTransform {
  static func read(_ words: String) -> CGAffineTransform {
    var whole = CGAffineTransform.identity
    for part in words.split(separator: ")") {
      guard let open = part.firstIndex(of: "(") else { continue }
      let name = part[..<open].trimmingCharacters(in: CharacterSet(charactersIn: ", \n\t\r"))
      let numbers = VectorLength.list(
        part[part.index(after: open)...].replacingOccurrences(of: "deg", with: ""))
      guard let first = numbers.first else { continue }
      whole = one(name, first, numbers).concatenating(whole)
    }
    return whole
  }

  private static func one(_ name: String, _ first: CGFloat, _ numbers: [CGFloat]) -> CGAffineTransform {
    let second = numbers.count > 1 ? numbers[1] : nil
    let angle = first * .pi / 180
    switch name {
    case "translate", "translateX": return CGAffineTransform(translationX: first, y: second ?? 0)
    case "translateY": return CGAffineTransform(translationX: 0, y: first)
    case "scale": return CGAffineTransform(scaleX: first, y: second ?? first)
    case "rotate": return rotation(angle, numbers)
    case "skewX": return CGAffineTransform(a: 1, b: 0, c: tan(angle), d: 1, tx: 0, ty: 0)
    case "skewY": return CGAffineTransform(a: 1, b: tan(angle), c: 0, d: 1, tx: 0, ty: 0)
    case "matrix":
      guard numbers.count > 5 else { return .identity }
      return CGAffineTransform(
        a: numbers[0], b: numbers[1], c: numbers[2], d: numbers[3], tx: numbers[4], ty: numbers[5])
    default: return .identity
    }
  }

  /// Three numbers turn it about the point the last two name.
  private static func rotation(_ angle: CGFloat, _ numbers: [CGFloat]) -> CGAffineTransform {
    guard numbers.count > 2 else { return CGAffineTransform(rotationAngle: angle) }
    return CGAffineTransform(translationX: numbers[1], y: numbers[2]).rotated(by: angle)
      .translatedBy(x: -numbers[1], y: -numbers[2])
  }

  static func box(_ words: String?) -> CGRect? {
    let numbers = VectorLength.list(words ?? "")
    guard numbers.count == 4, numbers[2] > 0, numbers[3] > 0 else { return nil }
    return CGRect(x: numbers[0], y: numbers[1], width: numbers[2], height: numbers[3])
  }

  static func fit(_ box: CGRect, into frame: CGRect, _ ratio: String?) -> CGAffineTransform {
    var across = frame.width / box.width
    var down = frame.height / box.height
    let words = ratio ?? "xMidYMid meet"
    if !words.contains("none") {
      across = words.contains("slice") ? max(across, down) : min(across, down)
      down = across
    }
    func share(_ least: String, _ most: String) -> CGFloat {
      words.contains(least) ? 0 : words.contains(most) ? 1 : 0.5
    }
    let left = frame.minX + (frame.width - box.width * across) * share("xMin", "xMax")
    let top = frame.minY + (frame.height - box.height * down) * share("YMin", "YMax")
    return CGAffineTransform(translationX: left, y: top).scaledBy(x: across, y: down)
      .translatedBy(x: -box.minX, y: -box.minY)
  }
}

struct VectorGradientReader {
  let builder: VectorBuilder
  let room: CGSize

  func read(_ element: VectorElement) -> VectorGradient? {
    guard element.name == "linearGradient" || element.name == "radialGradient" else { return nil }
    // What one gradient does not say, the one it refers to does.
    var said = element.attributes
    var stops = element
    var seen = [element]
    while let link = seen.last?.link, let next = builder.named[String(link.dropFirst())], seen.count < 8 {
      said.merge(next.attributes) { own, _ in own }
      if !stops.elements.contains(where: { $0.name == "stop" }) { stops = next }
      seen.append(next)
    }
    if let spread = said["spreadMethod"], spread != "pad" { builder.incomplete() }
    let boxed = said["gradientUnits"] != "userSpaceOnUse"
    func number(_ key: String, _ whole: CGFloat, _ fallback: CGFloat) -> CGFloat {
      said[key].flatMap { VectorLength.read($0, of: boxed ? 1 : whole) } ?? fallback * (boxed ? 1 : whole)
    }
    let radial = element.name == "radialGradient"
    var gradient = VectorGradient(
      stops: self.stops(stops), radial: radial,
      from: CGPoint(x: number("x1", room.width, 0), y: number("y1", room.height, 0)),
      into: CGPoint(x: number("x2", room.width, 1), y: number("y2", room.height, 0)),
      boxed: boxed, transform: VectorTransform.read(said["gradientTransform"] ?? ""))
    if radial {
      let middle = CGPoint(x: number("cx", room.width, 0.5), y: number("cy", room.height, 0.5))
      gradient.into = middle
      gradient.from = CGPoint(
        x: said["fx"] == nil ? middle.x : number("fx", room.width, 0.5),
        y: said["fy"] == nil ? middle.y : number("fy", room.height, 0.5))
      let whole = ((room.width * room.width + room.height * room.height) / 2).squareRoot()
      gradient.radius = max(0, number("r", whole, 0.5))
    }
    return gradient
  }

  private func stops(_ element: VectorElement) -> [VectorGradient.Stop] {
    var last = 0.0
    return element.elements.filter { $0.name == "stop" }.map { stop in
      let style = VectorStyle(stop, in: builder.sheet, under: VectorStyle())
      let offset = Double(stop.attributes["offset"].flatMap { VectorLength.read($0) } ?? 0)
      last = max(last, min(1, max(0, offset)))
      let color = style["stop-color"].flatMap(style.color) ?? .black
      return VectorGradient.Stop(offset: last, color: color.faded(Double(style.number("stop-opacity", 1))))
    }
  }
}

extension VectorGradient {
  func faded(_ opacity: Double) -> VectorGradient {
    guard opacity < 1 else { return self }
    var gradient = self
    gradient.stops = stops.map { Stop(offset: $0.offset, color: $0.color.faded(opacity)) }
    return gradient
  }
}

/// The words of a `<text>` and the `<tspan>`s in it.
struct VectorWordsReader {
  let builder: VectorBuilder
  let room: CGSize
  private(set) var words = VectorWords()
  private var place: VectorPlace?

  private struct VectorPlace {
    var across: CGFloat?
    var down: CGFloat?
    var shift = CGSize.zero
  }

  init(builder: VectorBuilder, room: CGSize) {
    self.builder = builder
    self.room = room
  }

  mutating func read(_ element: VectorElement, _ style: VectorStyle) {
    let top = words.runs.isEmpty && place == nil
    var next = place ?? VectorPlace()
    if let across = first(element, style, "x", room.width) ?? (top ? 0 : nil) { next.across = across }
    if let down = first(element, style, "y", room.height) ?? (top ? 0 : nil) { next.down = down }
    next.shift.width += first(element, style, "dx", room.width) ?? 0
    next.shift.height += first(element, style, "dy", room.height) ?? 0
    place = next
    if element.attributes["rotate"] != nil || element.attributes["textLength"] != nil { builder.incomplete() }
    for child in element.children {
      switch child {
      case .words(let text): add(text, style, keep: element.attributes["xml:space"] == "preserve")
      case .element(let inner) where inner.name == "tspan" || inner.name == "a":
        let look = VectorStyle(inner, in: builder.sheet, under: style)
        if look["display"] != "none" { read(inner, look) }
      case .element(let inner):
        if inner.name != "title", inner.name != "desc" { builder.incomplete() }
      }
    }
  }

  private func first(_ element: VectorElement, _ style: VectorStyle, _ key: String, _ whole: CGFloat) -> CGFloat? {
    let parts = (element.attributes[key] ?? "").split { $0 == "," || $0.isWhitespace }
    // One place for every letter is more than a line of text can say.
    if parts.count > 1 { builder.incomplete() }
    return parts.first.flatMap { VectorLength.read(String($0), of: whole, font: style.fontSize) }
  }

  private mutating func add(_ text: String, _ style: VectorStyle, keep: Bool) {
    var line = text
    if !keep {
      let parts = text.split(whereSeparator: \.isWhitespace)
      line = parts.joined(separator: " ")
      let follows = place == nil || (place?.across == nil && !words.runs.isEmpty)
      if text.first?.isWhitespace == true, follows, words.runs.last?.text.hasSuffix(" ") == false { line = " " + line }
      if !parts.isEmpty, text.last?.isWhitespace == true { line += " " }
    }
    guard !line.isEmpty, line != " " || !words.runs.isEmpty else { return }
    var run = VectorWords.Run(
      text: line, size: style.fontSize, weight: Self.weight(style["font-weight"]),
      italic: ["italic", "oblique"].contains(style["font-style"]), face: Self.face(style["font-family"]),
      anchor: Self.anchor(style["text-anchor"]),
      drop: Self.drop(style["dominant-baseline"] ?? style["alignment-baseline"]),
      spacing: style.number("letter-spacing", 0), color: .black)
    if let fill = style["fill"] { run.color = style.color(fill) ?? (fill == "none" ? .clear : .black) }
    if let fill = style["fill"], fill.hasPrefix("url(") { builder.incomplete() }
    run.color = run.color.faded(Double(style.number("fill-opacity", 1)))
    if let place {
      run.across = place.across
      run.down = place.down
      run.shift = place.shift
    }
    place = nil
    words.runs.append(run)
  }

  private static func weight(_ words: String?) -> Int {
    switch words {
    case nil, "normal": return 400
    case "bold", "bolder": return 700
    case "lighter": return 300
    default: return words.flatMap { Int($0) } ?? 400
    }
  }

  private static func face(_ words: String?) -> VectorWords.Face {
    let family = (words ?? "").lowercased()
    if family.contains("mono") || family.contains("courier") || family.contains("consolas") { return .mono }
    if family.contains("serif"), !family.contains("sans") { return .serif }
    return family.contains("georgia") || family.contains("times") ? .serif : .plain
  }

  private static func anchor(_ words: String?) -> VectorWords.Anchor {
    words == "middle" ? .middle : words == "end" ? .end : .start
  }

  /// How far below its place a line of words hangs, in letter sizes.
  private static func drop(_ words: String?) -> CGFloat {
    switch words {
    case "middle", "central": return 0.35
    case "hanging", "text-before-edge", "before-edge", "text-top": return 0.8
    case "text-after-edge", "after-edge", "ideographic", "text-bottom": return -0.2
    default: return 0
    }
  }
}
