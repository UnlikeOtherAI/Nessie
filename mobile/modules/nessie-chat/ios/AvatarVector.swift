import CoreGraphics
import Foundation
// The host checks compile the library's path reader together with this file.
#if canImport(NessieUI)
import NessieUI
#endif

/// Draws the avatars UOA generates: rectangles, circles and paths in plain colours
/// (`API/src/utils/avatar-svg.styles.ts` in its repository). This is no general SVG reader. A document with
/// anything else draws nothing, and the initials stand in its place. Android reads the same documents in
/// `AvatarImage.kt`.
enum AvatarVector {
  /// The picture with its longer edge `side` pixels long.
  static func image(_ data: Data, side: Int) -> CGImage? {
    let reader = AvatarVectorReader()
    let parser = XMLParser(data: data)
    parser.delegate = reader
    guard side > 0, parser.parse(), !reader.failed, let box = reader.box else { return nil }
    let scale = CGFloat(side) / max(box.width, box.height)
    let width = max(1, Int((box.width * scale).rounded()))
    let height = max(1, Int((box.height * scale).rounded()))
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
      let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { return nil }
    // An SVG counts down from the top, Core Graphics up from the bottom.
    context.translateBy(x: 0, y: CGFloat(height))
    context.scaleBy(x: scale, y: -scale)
    context.translateBy(x: -box.minX, y: -box.minY)
    for shape in reader.shapes { shape.draw(in: context) }
    return context.makeImage()
  }
}

private struct AvatarVectorShape {
  let path: CGPath
  let fill: CGColor?
  let stroke: CGColor?
  let lineWidth: CGFloat

  func draw(in context: CGContext) {
    if let fill {
      context.addPath(path)
      context.setFillColor(fill)
      context.fillPath()
    }
    if let stroke, lineWidth > 0 {
      context.addPath(path)
      context.setStrokeColor(stroke)
      context.setLineWidth(lineWidth)
      context.strokePath()
    }
  }
}

private final class AvatarVectorReader: NSObject, XMLParserDelegate {
  private(set) var box: CGRect?
  private(set) var shapes: [AvatarVectorShape] = []
  private(set) var failed = false

  private static let limit = 512
  private static let paint: Set<String> = ["fill", "stroke", "stroke-width"]
  /// What an element may say. Anything more would change the picture without being drawn.
  private static let known: [String: Set<String>] = [
    "svg": ["xmlns", "viewBox", "width", "height", "role", "aria-label"], "g": [],
    "rect": paint.union(["x", "y", "width", "height"]), "circle": paint.union(["cx", "cy", "r"]),
    "path": paint.union(["d"])
  ]

  func parser(
    _ parser: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?,
    attributes: [String: String] = [:]
  ) {
    guard let known = Self.known[name], known.isSuperset(of: attributes.keys), (name == "svg") == (box == nil),
      shapes.count < Self.limit, read(name, attributes)
    else {
      failed = true
      parser.abortParsing()
      return
    }
  }

  private func read(_ name: String, _ attributes: [String: String]) -> Bool {
    func number(_ key: String, _ fallback: CGFloat? = nil) -> CGFloat? {
      guard let text = attributes[key] else { return fallback }
      return Double(text).flatMap { $0.isFinite ? CGFloat($0) : nil }
    }
    switch name {
    case "svg":
      if let text = attributes["viewBox"] {
        let parts = text.split(whereSeparator: { $0 == " " || $0 == "," }).compactMap { Double($0) }
        guard parts.count == 4 else { return false }
        box = CGRect(x: parts[0], y: parts[1], width: parts[2], height: parts[3])
      } else if let width = number("width"), let height = number("height") {
        box = CGRect(x: 0, y: 0, width: width, height: height)
      }
      return box.map { $0.width > 0 && $0.height > 0 && $0.width.isFinite && $0.height.isFinite } ?? false
    case "g":
      return true
    case "rect":
      guard let x = number("x", 0), let y = number("y", 0), let width = number("width"),
        let height = number("height"), width >= 0, height >= 0
      else { return false }
      return add(CGPath(rect: CGRect(x: x, y: y, width: width, height: height), transform: nil), attributes)
    case "circle":
      guard let x = number("cx", 0), let y = number("cy", 0), let radius = number("r"), radius >= 0
      else { return false }
      let square = CGRect(x: x - radius, y: y - radius, width: radius * 2, height: radius * 2)
      return add(CGPath(ellipseIn: square, transform: nil), attributes)
    default:
      guard let text = attributes["d"] else { return false }
      let path = NessieVectorPath(text)
      return path.isComplete && add(path.cgPath, attributes)
    }
  }

  private func add(_ path: CGPath, _ attributes: [String: String]) -> Bool {
    guard let fill = AvatarVectorColor.read(attributes["fill"] ?? "#000000"),
      let stroke = AvatarVectorColor.read(attributes["stroke"] ?? "none"),
      let width = Double(attributes["stroke-width"] ?? "1"), width.isFinite
    else { return false }
    shapes.append(
      AvatarVectorShape(path: path, fill: fill.color, stroke: stroke.color, lineWidth: CGFloat(width)))
    return true
  }
}

/// `none`, `#rgb`, `#rrggbb` or `hsl(h, s%, l%)`.
private struct AvatarVectorColor {
  /// Nil paints nothing.
  let color: CGColor?

  static func read(_ text: String) -> AvatarVectorColor? {
    if text == "none" { return AvatarVectorColor(color: nil) }
    if text.hasPrefix("#") { return hex(text.dropFirst()) }
    guard text.hasPrefix("hsl("), text.hasSuffix(")") else { return nil }
    let parts = text.dropFirst(4).dropLast().split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
    guard parts.count == 3, let hue = Double(parts[0]), parts[1].hasSuffix("%"), parts[2].hasSuffix("%"),
      let saturation = Double(parts[1].dropLast()), let lightness = Double(parts[2].dropLast()),
      hue.isFinite, (0...100).contains(saturation), (0...100).contains(lightness)
    else { return nil }
    return hsl(hue, saturation / 100, lightness / 100)
  }

  private static func hex(_ digits: Substring) -> AvatarVectorColor? {
    let full = digits.count == 3 ? digits.map { "\($0)\($0)" }.joined() : String(digits)
    guard full.count == 6, full.allSatisfy(\.isHexDigit), let value = UInt32(full, radix: 16) else { return nil }
    return rgb(Double(value >> 16 & 0xff) / 255, Double(value >> 8 & 0xff) / 255, Double(value & 0xff) / 255)
  }

  private static func hsl(_ hue: Double, _ saturation: Double, _ lightness: Double) -> AvatarVectorColor {
    let turn = (hue.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360) / 30
    let reach = saturation * min(lightness, 1 - lightness)
    func channel(_ offset: Double) -> Double {
      let place = (offset + turn).truncatingRemainder(dividingBy: 12)
      return lightness - reach * max(-1, min(place - 3, 9 - place, 1))
    }
    return rgb(channel(0), channel(8), channel(4))
  }

  private static func rgb(_ red: Double, _ green: Double, _ blue: Double) -> AvatarVectorColor {
    AvatarVectorColor(color: CGColor(srgbRed: red, green: green, blue: blue, alpha: 1))
  }
}
