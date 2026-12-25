import CoreGraphics
import Foundation

/// The `d` of an SVG path, read into lines and curves: M, L, H, V, C, S, Q, T, A and Z, from the page's corner or
/// from the last point. Reading stops at the first mistake and keeps what came before it, as a browser does.
public struct NessieVectorPath: Equatable, @unchecked Sendable {
  enum Step: Equatable {
    case move(CGPoint)
    case line(CGPoint)
    case curve(CGPoint, CGPoint, CGPoint)
    case close
  }

  let steps: [Step]
  /// False when the text says something that is not a path; `cgPath` then holds the part before it.
  public let isComplete: Bool
  public let cgPath: CGPath

  public init(_ text: String) {
    var reader = VectorPathReader(bytes: Array(text.utf8))
    let complete = reader.run()
    self.init(steps: reader.steps, isComplete: complete)
  }

  init(steps: [Step], isComplete: Bool = true) {
    let path = CGMutablePath()
    for step in steps {
      switch step {
      case .move(let end): path.move(to: end)
      case .line(let end): path.addLine(to: end)
      case .curve(let first, let second, let end): path.addCurve(to: end, control1: first, control2: second)
      case .close: path.closeSubpath()
      }
    }
    self.steps = steps
    self.isComplete = isComplete
    cgPath = path
  }

  public static func == (lhs: Self, rhs: Self) -> Bool { lhs.steps == rhs.steps }
}

private struct VectorPathReader {
  let bytes: [UInt8]
  private(set) var steps: [NessieVectorPath.Step] = []
  private var position = 0
  private var current = CGPoint.zero
  private var start = CGPoint.zero
  /// The last handle of the curve before, which a smooth curve mirrors, and whether that curve had one or two.
  private var handle: CGPoint?
  private var quadratic = false

  init(bytes: [UInt8]) { self.bytes = bytes }

  mutating func run() -> Bool {
    var command: UInt8?
    while true {
      skipSeparators()
      guard position < bytes.count else { return command != nil }
      if Self.isLetter(bytes[position]) {
        command = bytes[position]
        position += 1
      } else if command == Self.letter("Z") || command == Self.letter("z") {
        return false
      }
      guard let now = command, !steps.isEmpty || now | 0x20 == Self.letter("m"), step(now) else { return false }
      // More points after a move are lines.
      if now == Self.letter("M") { command = Self.letter("L") }
      if now == Self.letter("m") { command = Self.letter("l") }
    }
  }

  private mutating func step(_ command: UInt8) -> Bool {
    let origin = command & 0x20 != 0 ? current : .zero
    // Only a curve of the same kind right before lends its handle.
    let carried = Carried(handle: handle, quadratic: quadratic)
    handle = nil
    switch Character(UnicodeScalar(command | 0x20)) {
    case "m", "l", "h", "v": return straight(command | 0x20, origin)
    case "c", "s": return cubicCurve(smooth: command | 0x20 == Self.letter("s"), origin, carried)
    case "q", "t": return quadraticCurve(smooth: command | 0x20 == Self.letter("t"), origin, carried)
    case "a": return arc(origin)
    case "z":
      steps.append(.close)
      current = start
      return true
    default: return false
    }
  }

  private struct Carried {
    let handle: CGPoint?
    let quadratic: Bool
  }

  private mutating func straight(_ command: UInt8, _ origin: CGPoint) -> Bool {
    if command == Self.letter("h") || command == Self.letter("v") {
      guard let length = number() else { return false }
      let across = command == Self.letter("h")
      line(CGPoint(x: across ? origin.x + length : current.x, y: across ? current.y : origin.y + length))
      return true
    }
    guard let end = point(origin) else { return false }
    if command == Self.letter("l") {
      line(end)
    } else {
      steps.append(.move(end))
      current = end
      start = end
    }
    return true
  }

  private mutating func cubicCurve(smooth: Bool, _ origin: CGPoint, _ carried: Carried) -> Bool {
    let mirrored = carried.quadratic ? current : Self.mirror(carried.handle, about: current)
    guard let first = smooth ? mirrored : point(origin), let second = point(origin), let end = point(origin)
    else { return false }
    curve(first, second, end)
    return true
  }

  private mutating func quadraticCurve(smooth: Bool, _ origin: CGPoint, _ carried: Carried) -> Bool {
    let mirrored = carried.quadratic ? Self.mirror(carried.handle, about: current) : current
    guard let middle = smooth ? mirrored : point(origin), let end = point(origin) else { return false }
    quadraticCurve(middle, end)
    return true
  }

  private mutating func line(_ end: CGPoint) {
    steps.append(.line(end))
    current = end
  }

  private mutating func curve(_ first: CGPoint, _ second: CGPoint, _ end: CGPoint) {
    steps.append(.curve(first, second, end))
    handle = second
    quadratic = false
    current = end
  }

  /// The same curve with two handles, each two thirds of the way to the one it had.
  private mutating func quadraticCurve(_ middle: CGPoint, _ end: CGPoint) {
    func towards(_ point: CGPoint) -> CGPoint {
      CGPoint(x: point.x + (middle.x - point.x) * 2 / 3, y: point.y + (middle.y - point.y) * 2 / 3)
    }
    curve(towards(current), towards(end), end)
    handle = middle
    quadratic = true
  }

  private mutating func arc(_ origin: CGPoint) -> Bool {
    guard let radiusX = number(), let radiusY = number(), let turn = number(), let large = flag(),
      let sweep = flag(), let end = point(origin)
    else { return false }
    let radii = CGSize(width: abs(radiusX), height: abs(radiusY))
    if current == end { return true }
    guard radii.width > 0, radii.height > 0 else {
      line(end)
      return true
    }
    steps += VectorArc(radii: radii, turn: turn, large: large, sweep: sweep).curves(from: current, to: end)
    current = end
    return true
  }

  private static func mirror(_ handle: CGPoint?, about point: CGPoint) -> CGPoint {
    handle.map { CGPoint(x: 2 * point.x - $0.x, y: 2 * point.y - $0.y) } ?? point
  }

  private mutating func point(_ origin: CGPoint) -> CGPoint? {
    guard let across = number(), let down = number() else { return nil }
    return CGPoint(x: origin.x + across, y: origin.y + down)
  }

  /// One digit: `0 01 10 10` may be written `0 0110 10`.
  private mutating func flag() -> Bool? {
    skipSeparators()
    guard position < bytes.count, bytes[position] == Self.letter("0") || bytes[position] == Self.letter("1")
    else { return nil }
    position += 1
    return bytes[position - 1] == Self.letter("1")
  }

  private mutating func number() -> CGFloat? {
    skipSeparators()
    let start = position
    var points = 0
    while position < bytes.count {
      let byte = bytes[position]
      let afterExponent = position > start && bytes[position - 1] | 0x20 == Self.letter("e")
      let sign = byte == Self.letter("-") || byte == Self.letter("+")
      if sign, position > start, !afterExponent { break }
      if byte == Self.letter(".") {
        points += 1
        if points > 1 { break }
      }
      let digit = byte >= Self.letter("0") && byte <= Self.letter("9")
      guard digit || sign || byte == Self.letter(".") || (byte | 0x20 == Self.letter("e") && position > start)
      else { break }
      position += 1
    }
    guard let text = String(bytes: bytes[start..<position], encoding: .utf8), let value = Double(text),
      value.isFinite
    else { return nil }
    return CGFloat(value)
  }

  private mutating func skipSeparators() {
    while position < bytes.count, bytes[position] <= Self.letter(" ") || bytes[position] == Self.letter(",") {
      position += 1
    }
  }

  private static func isLetter(_ byte: UInt8) -> Bool {
    byte | 0x20 >= letter("a") && byte | 0x20 <= letter("z")
  }

  private static func letter(_ character: Unicode.Scalar) -> UInt8 { UInt8(ascii: character) }
}

/// The arc between two points, as SVG 1.1 (F.6.5) finds its centre, in curves of a quarter turn or less.
struct VectorArc {
  let radii: CGSize
  let turn: CGFloat
  let large: Bool
  let sweep: Bool

  func curves(from start: CGPoint, to end: CGPoint) -> [NessieVectorPath.Step] {
    let angle = turn * .pi / 180
    // The points on a circle of radius one about an unknown centre: no turn, no stretch.
    let halfX = (start.x - end.x) / 2
    let halfY = (start.y - end.y) / 2
    let alongX = cos(angle) * halfX + sin(angle) * halfY
    let alongY = cos(angle) * halfY - sin(angle) * halfX
    // Radii too short to reach both points grow until they do.
    let reach = alongX * alongX / (radii.width * radii.width) + alongY * alongY / (radii.height * radii.height)
    let grow = max(1, reach.squareRoot())
    let radiusX = radii.width * grow
    let radiusY = radii.height * grow
    let unitX = alongX / radiusX
    let unitY = alongY / radiusY
    let away = max(0, 1 / (unitX * unitX + unitY * unitY) - 1).squareRoot() * (large == sweep ? -1 : 1)
    let centre = CGPoint(x: away * unitY, y: -away * unitX)
    let first = atan2(unitY - centre.y, unitX - centre.x)
    var swept = atan2(-unitY - centre.y, -unitX - centre.x) - first
    if sweep, swept < 0 { swept += 2 * .pi }
    if !sweep, swept > 0 { swept -= 2 * .pi }
    let place = CGAffineTransform(translationX: (start.x + end.x) / 2, y: (start.y + end.y) / 2)
      .rotated(by: angle).scaledBy(x: radiusX, y: radiusY).translatedBy(x: centre.x, y: centre.y)
    let count = max(1, Int((abs(swept) / (.pi / 2) - 0.0001).rounded(.up)))
    let part = swept / CGFloat(count)
    let pull = 4 / 3 * tan(part / 4)
    return (0..<count).map { index in
      let left = first + part * CGFloat(index)
      let right = left + part
      let last = index == count - 1
      return .curve(
        CGPoint(x: cos(left) - pull * sin(left), y: sin(left) + pull * cos(left)).applying(place),
        CGPoint(x: cos(right) + pull * sin(right), y: sin(right) - pull * cos(right)).applying(place),
        last ? end : CGPoint(x: cos(right), y: sin(right)).applying(place))
    }
  }
}
