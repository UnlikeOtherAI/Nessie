import Foundation

/// The colours an organisation chose, and what they do to the text on them. The server derives and refuses with
/// the same formula (`packages/schemas/src/organization-theme.ts`), so both ends must give one answer.
struct OrgTheme: Equatable {
  var dark: Bool
  var accent: String
  var surface: String
  /// Nil derives it from the accent.
  var sidebar: String?

  /// The most neutral place to start, and valid as it stands.
  static let starting = OrgTheme(dark: false, accent: "#2563eb", surface: "#f8fafc", sidebar: nil)

  init(dark: Bool, accent: String, surface: String, sidebar: String?) {
    self.dark = dark
    self.accent = accent
    self.surface = surface
    self.sidebar = sidebar
  }

  init?(_ saved: ChatValue) {
    guard !saved["accent"].text.isEmpty else { return nil }
    let sidebar = saved["sidebar"].text
    self.init(
      dark: saved["appearance"].text == "dark", accent: saved["accent"].text, surface: saved["surface"].text,
      sidebar: sidebar.isEmpty ? nil : sidebar)
  }

  var body: [String: Any] {
    [
      "appearance": dark ? "dark" : "light", "accent": accent, "surface": surface,
      "sidebar": sidebar.map { $0 as Any } ?? NSNull(),
    ]
  }
}

/// A finding about a palette. A blocking one keeps it from being saved.
struct OrgThemeCheck: Equatable {
  let id: String
  var ratio: Double?
  let blocking: Bool
}

struct OrgThemeResult: Equatable {
  let sidebar: String
  let text: String
  let secondary: String
  let link: String
  let onAccent: String
  let checks: [OrgThemeCheck]

  var valid: Bool { !checks.contains(where: \.blocking) }

  init(_ theme: OrgTheme) {
    let dark = theme.dark
    let surface = OrgOklch(hex: theme.surface)
    let accent = OrgOklch(hex: theme.accent)
    let derived = dark
      ? OrgOklch(surface.light - 0.02, min(0.04, max(accent.chroma * 0.4, 0.015)), accent.hue)
      : OrgOklch(min(1, surface.light + 0.02), min(0.01, surface.chroma), accent.hue)
    let sidebar = theme.sidebar ?? derived.hex
    let side = OrgOklch(hex: sidebar)
    let hue = theme.sidebar != nil && side.chroma >= 0.01 ? side.hue : accent.hue
    let rail = OrgOklch(
      side.light + (dark ? 0.04 : -0.04), min(dark ? 0.1 : 0.04, side.chroma * 1.6 + 0.01), hue).hex
    let panel = dark
      ? OrgOklch(surface.light + 0.04, surface.chroma, surface.hue).hex
      : OrgOklch(min(1, surface.light + 0.02), surface.chroma * 0.5, surface.hue).hex
    let main = theme.surface
    let step = dark ? 0.02 : -0.02
    self.sidebar = sidebar
    text = OrgOklch(dark ? 0.92 : 0.23, dark ? 0.005 : min(0.02, side.chroma), hue)
      .solved(step, against: [main, panel], floor: 7)
    secondary = OrgOklch(dark ? 0.66 : 0.53, dark ? 0.015 : 0.02, hue)
      .solved(step, against: [main, panel, sidebar, rail], floor: 4.5)
    link = accent.solved(step, against: [main, panel], floor: 4.5)
    onAccent = OrgOklch.contrast(theme.accent, "#ffffff") >= 4.5 ? "#ffffff" : "#000000"

    var checks: [OrgThemeCheck] = []
    if dark ? surface.light > 0.35 : surface.light < 0.85 {
      checks.append(OrgThemeCheck(id: "surface-band", blocking: true))
    }
    if surface.chroma > 0.05 { checks.append(OrgThemeCheck(id: "surface-chroma", blocking: true)) }
    if theme.sidebar != nil, dark ? side.light > 0.36 : side.light < 0.8 {
      checks.append(OrgThemeCheck(id: "sidebar-band", blocking: true))
    }
    for (id, against, blocking) in [
      ("accent-on-main", main, true), ("accent-on-panel", panel, true), ("accent-on-sidebar", sidebar, false),
    ] {
      let ratio = OrgOklch.contrast(theme.accent, against)
      if ratio < 3 { checks.append(OrgThemeCheck(id: id, ratio: ratio, blocking: blocking)) }
    }
    let danger = OrgOklch(hex: dark ? "#ef4444" : "#dc2626")
    let apart = abs(accent.hue - danger.hue)
    if accent.chroma >= 0.08, min(apart, 360 - apart) <= 18 {
      checks.append(OrgThemeCheck(id: "accent-near-danger", blocking: false))
    }
    self.checks = checks
  }
}

/// A colour by how light, how strong and which hue it looks. Björn Ottosson's published OKLab matrices.
private struct OrgOklch {
  var light: Double
  var chroma: Double
  var hue: Double

  init(_ light: Double, _ chroma: Double, _ hue: Double) {
    self.light = light
    self.chroma = chroma
    self.hue = hue
  }

  init(hex: String) {
    let (r, g, b) = Self.linear(hex)
    let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    let s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    let across = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
    let up = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
    self.init(
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, (across * across + up * up).squareRoot(),
      (atan2(up, across) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360))
  }

  /// Out of the screen's range it gives up chroma in steps and keeps its lightness and hue.
  var hex: String {
    let bounded = min(1, max(0, light))
    var strength = max(0, chroma)
    while strength > 0 {
      let linear = Self.linear(bounded, strength, hue)
      if linear.allSatisfy({ $0 >= -1e-6 && $0 <= 1 + 1e-6 }) { return Self.hex(linear) }
      strength -= 0.005
    }
    return Self.hex(Self.linear(bounded, 0, hue))
  }

  /// Steps the lightness until the colour clears `floor` on every surface it lands on.
  func solved(_ step: Double, against surfaces: [String], floor: Double) -> String {
    var candidate = hex
    for index in 1...40 {
      if surfaces.allSatisfy({ Self.contrast(candidate, $0) >= floor }) { break }
      let next = light + step * Double(index)
      if next <= 0 || next >= 1 { break }
      candidate = OrgOklch(next, chroma, hue).hex
    }
    return candidate
  }

  static func contrast(_ first: String, _ second: String) -> Double {
    let one = luminance(first)
    let other = luminance(second)
    return (max(one, other) + 0.05) / (min(one, other) + 0.05)
  }

  private static func luminance(_ hex: String) -> Double {
    let (r, g, b) = linear(hex)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }

  private static func linear(_ hex: String) -> (Double, Double, Double) {
    let value = Int(hex.drop { $0 == "#" }, radix: 16) ?? 0
    func channel(_ shift: Int) -> Double {
      let part = Double((value >> shift) & 0xff) / 255
      return part <= 0.04045 ? part / 12.92 : pow((part + 0.055) / 1.055, 2.4)
    }
    return (channel(16), channel(8), channel(0))
  }

  private static func linear(_ light: Double, _ chroma: Double, _ hue: Double) -> [Double] {
    let across = cos(hue * .pi / 180) * chroma
    let up = sin(hue * .pi / 180) * chroma
    let l = pow(light + 0.3963377774 * across + 0.2158037573 * up, 3)
    let m = pow(light - 0.1055613458 * across - 0.0638541728 * up, 3)
    let s = pow(light - 0.0894841775 * across - 1.291485548 * up, 3)
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ]
  }

  private static func hex(_ linear: [Double]) -> String {
    "#" + linear.map { part in
      let shown = part <= 0.0031308 ? 12.92 * part : 1.055 * pow(part, 1 / 2.4) - 0.055
      return String(format: "%02x", Int((min(1, max(0, shown)) * 255).rounded()))
    }.joined()
  }
}
