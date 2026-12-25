import CoreGraphics
import Foundation

/// A colour as a drawing writes it: a name, `#rgb`, `rgb()` or `hsl()`, with or without transparency.
struct VectorColor: Equatable, Sendable {
  var red: Double
  var green: Double
  var blue: Double
  var alpha: Double = 1

  static let black = VectorColor(red: 0, green: 0, blue: 0)
  static let clear = VectorColor(red: 0, green: 0, blue: 0, alpha: 0)

  var cgColor: CGColor { CGColor(srgbRed: red, green: green, blue: blue, alpha: alpha) }

  func faded(_ opacity: Double) -> VectorColor {
    var color = self
    color.alpha *= min(1, max(0, opacity))
    return color
  }

  /// Nil for words that are no colour. `currentColor` is the caller's to resolve.
  static func read(_ words: String) -> VectorColor? {
    let text = words.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if text == "transparent" { return .clear }
    if text.hasPrefix("#") { return hex(text.dropFirst()) }
    if let named = VectorColorNames.all[text] { return hex(named) }
    guard text.hasSuffix(")"), let open = text.firstIndex(of: "(") else { return nil }
    let parts = text[text.index(after: open)...].dropLast()
      .split { $0 == "," || $0 == "/" || $0.isWhitespace }.map(String.init)
    guard parts.count == 3 || parts.count == 4 else { return nil }
    let alpha = parts.count == 4 ? share(parts[3], of: 1) : 1
    switch text[..<open] {
    case "rgb", "rgba":
      guard let red = share(parts[0], of: 255), let green = share(parts[1], of: 255),
        let blue = share(parts[2], of: 255), let alpha else { return nil }
      return VectorColor(red: red, green: green, blue: blue, alpha: alpha)
    case "hsl", "hsla":
      let turn = parts[0].hasSuffix("deg") ? String(parts[0].dropLast(3)) : parts[0]
      guard let hue = Double(turn), hue.isFinite, let saturation = share(parts[1], of: 100),
        let lightness = share(parts[2], of: 100), let alpha else { return nil }
      return hsl(hue, saturation, lightness).faded(alpha)
    default: return nil
    }
  }

  /// A part between nothing and all: `50%`, or a number out of `whole`.
  private static func share(_ text: String, of whole: Double) -> Double? {
    let percent = text.hasSuffix("%")
    guard let value = Double(percent ? String(text.dropLast()) : text), value.isFinite else { return nil }
    return min(1, max(0, value / (percent ? 100 : whole)))
  }

  private static func hex(_ digits: some StringProtocol) -> VectorColor? {
    let full = digits.count < 5 ? digits.map { "\($0)\($0)" }.joined() : String(digits)
    guard full.count == 6 || full.count == 8, full.allSatisfy(\.isHexDigit), let value = UInt64(full, radix: 16)
    else { return nil }
    let color = full.count == 8 ? value >> 8 : value
    return VectorColor(
      red: Double(color >> 16 & 0xff) / 255, green: Double(color >> 8 & 0xff) / 255, blue: Double(color & 0xff) / 255,
      alpha: full.count == 8 ? Double(value & 0xff) / 255 : 1)
  }

  private static func hsl(_ hue: Double, _ saturation: Double, _ lightness: Double) -> VectorColor {
    let turn = (hue.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360) / 30
    let reach = saturation * min(lightness, 1 - lightness)
    func channel(_ offset: Double) -> Double {
      let place = (offset + turn).truncatingRemainder(dividingBy: 12)
      return lightness - reach * max(-1, min(place - 3, 9 - place, 1))
    }
    return VectorColor(red: channel(0), green: channel(8), blue: channel(4))
  }
}
