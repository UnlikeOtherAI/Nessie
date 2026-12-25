import Foundation

/// The arithmetic behind the colour picker, the same as the web's (`@nessie/schemas`, colour.ts).
public enum NessieColorMath {
  /// Hue in degrees, saturation and lightness from 0 to 1.
  public struct HSL: Equatable, Sendable {
    public var hue: Double
    public var saturation: Double
    public var lightness: Double

    public init(hue: Double, saturation: Double, lightness: Double) {
      self.hue = hue
      self.saturation = saturation
      self.lightness = lightness
    }
  }

  /// `#rgb` or `#rrggbb` as lower-case `#rrggbb`; nil for anything else. The `#` may be left out.
  public static func normalise(_ value: String) -> String? {
    var text = value.trimmingCharacters(in: .whitespaces).lowercased()
    if !text.hasPrefix("#") { text = "#" + text }
    let digits = text.dropFirst()
    guard digits.allSatisfy(\.isHexDigit) else { return nil }
    if digits.count == 3 { return "#" + digits.map { "\($0)\($0)" }.joined() }
    return digits.count == 6 ? text : nil
  }

  private static func channels(_ hex: String) -> [Double] {
    let value = normalise(hex).flatMap { UInt32($0.dropFirst(), radix: 16) } ?? 0
    return [16, 8, 0].map { Double(value >> $0 & 0xFF) / 255 }
  }

  public static func hsl(_ hex: String) -> HSL {
    let rgb = channels(hex)
    let high = rgb.max() ?? 0, low = rgb.min() ?? 0, range = high - low
    let lightness = (high + low) / 2
    guard range > 0 else { return HSL(hue: 0, saturation: 0, lightness: lightness) }
    let saturation = range / (1 - abs(2 * lightness - 1))
    let sixth: Double
    if high == rgb[0] {
      sixth = ((rgb[1] - rgb[2]) / range).truncatingRemainder(dividingBy: 6)
    } else if high == rgb[1] {
      sixth = (rgb[2] - rgb[0]) / range + 2
    } else {
      sixth = (rgb[0] - rgb[1]) / range + 4
    }
    return HSL(hue: (sixth * 60 + 360).truncatingRemainder(dividingBy: 360), saturation: min(1, saturation),
      lightness: lightness)
  }

  public static func hex(_ colour: HSL) -> String {
    let chroma = (1 - abs(2 * colour.lightness - 1)) * colour.saturation
    let part = (colour.hue.truncatingRemainder(dividingBy: 360)) / 60
    let second = chroma * (1 - abs(part.truncatingRemainder(dividingBy: 2) - 1))
    let base = colour.lightness - chroma / 2
    let turned: [[Double]] = [
      [chroma, second, 0], [second, chroma, 0], [0, chroma, second],
      [0, second, chroma], [second, 0, chroma], [chroma, 0, second]
    ]
    let rgb = turned[min(5, max(0, Int(part)))]
    return "#" + rgb.map { String(format: "%02x", Int((min(1, max(0, $0 + base)) * 255).rounded())) }.joined()
  }

  /// How far apart two colours are as text and its surface: 1 is none, 21 is black on white (WCAG).
  public static func contrast(_ first: String, _ second: String) -> Double {
    func luminance(_ hex: String) -> Double {
      let linear = channels(hex).map { $0 <= 0.04045 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
      return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
    }
    let one = luminance(first), two = luminance(second)
    return (max(one, two) + 0.05) / (min(one, two) + 0.05)
  }
}
