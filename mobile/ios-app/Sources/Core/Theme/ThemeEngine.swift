import Foundation

/// OKLCH + WCAG 2.x colour maths and CSS variable layer resolver matching
/// `packages/schemas/src/{colour,organization-theme,custom-theme}.ts` and
/// `mobile/src/core/theme/palette.ts`.
public enum ThemeEngine {
  public struct EvaluatedOrgTheme: Sendable, Equatable {
    public let colorScheme: String
    public let tokens: [String: String]
  }

  public struct UploadedTheme: Sendable {
    public let id: String
    public let appearance: String
    public let colors: [String: String]
    public let navAppearance: String?
    public let navColors: [String: String]?
    public let teamLogoBase64: String?
  }

  public struct Look: Sendable {
    public let applied: String
    public let custom: UploadedTheme?
    public let organization: EvaluatedOrgTheme?
    public let single: Bool
    public let dark: Bool
    public let focus: Bool
    public let familyView: String?
  }

  public struct ResolvedPalette: Sendable, Equatable {
    public let accent: String
    public let accentStrong: String
    public let background: String
    public let chromeSurface: String
    public let headerSurface: String
    public let headerText: String
    public let inactive: String
    public let listSurface: String
    public let listText: String
    public let listTextMuted: String
    public let onAccent: String
    public let scheme: String
    public let text: String
    public let textMuted: String
    public let chatColors: [String: String]
  }

  private struct PaletteCatalog: Decodable {
    let root: [String: String]
    let themes: [String: [String: String]]
    let navigation: [String: [String: String]]
    let nebulaPhone: [String: String]
    let nebulaPhoneDark: [String: String]
    let focusChrome: [String: String]
    let focusContent: [String: String]
    let family: [String: String]
    let familyDark: [String: String]
  }

  private static let builtInSignInThemes: Set<String> = [
    "nessie", "nebula", "midnight", "daylight", "blckwhte", "forest",
    "ocean", "sunset", "rose", "graphite", "sandstone", "contrast",
  ]

  private static let varRegex = try? NSRegularExpression(pattern: #"var\(--([\w-]+)\)"#)

  private static let catalog: PaletteCatalog = {
    let candidates = [
      Bundle.main.url(forResource: "palettes.generated", withExtension: "json", subdirectory: "Config"),
      Bundle.main.url(forResource: "palettes.generated", withExtension: "json"),
    ].compactMap { $0 }
    for url in candidates {
      if let data = try? Data(contentsOf: url),
         let parsed = try? JSONDecoder().decode(PaletteCatalog.self, from: data) {
        return parsed
      }
    }
    return PaletteCatalog(
      root: [:], themes: [:], navigation: [:], nebulaPhone: [:],
      nebulaPhoneDark: [:], focusChrome: [:], focusContent: [:], family: [:], familyDark: [:]
    )
  }()

  public static func resolveThemeChoice(
    serverChoice: String?,
    systemDark: Bool,
    organizationHasTheme: Bool,
    defaultChoice: String?,
    availableCustomThemes: [String]
  ) -> (applied: String, choice: String) {
    let inherited = defaultChoice ?? (organizationHasTheme ? "organization" : "nessie")
    let choice: String
    if let server = serverChoice, !server.isEmpty, server != "team-default" {
      choice = server
    } else {
      choice = inherited
    }
    if choice.hasPrefix("custom:") && !availableCustomThemes.contains(choice) {
      let safeDefault = inherited.hasPrefix("custom:") && !availableCustomThemes.contains(inherited)
        ? "nessie" : inherited
      return resolveThemeChoice(
        serverChoice: nil, systemDark: systemDark,
        organizationHasTheme: organizationHasTheme,
        defaultChoice: safeDefault, availableCustomThemes: availableCustomThemes
      )
    }
    if choice == "system" {
      return (systemDark ? "midnight" : "daylight", choice)
    }
    if choice == "organization" {
      return (organizationHasTheme ? "organization" : "nessie", choice)
    }
    return (choice, choice)
  }

  public static func signInTheme(applied: String, appearance: String?) -> String {
    if builtInSignInThemes.contains(applied) { return applied }
    return appearance == "light" ? "daylight" : "midnight"
  }

  public static func resolvePalette(_ look: Look) -> ResolvedPalette {
    let root = documentLayer(for: look)
    let focus = look.focus && look.familyView == nil
    let around = navigationLayer(for: look)
    let chrome = around.map { applyLayer($0, over: root) } ?? root
    let content = focus ? applyLayer(catalog.focusContent, over: root) : root
    let list = (focus && look.single) ? content : chrome
    let focusSurface = focus ? content["main"] : nil
    let background: String
    if !look.single {
      background = chrome["rail"] ?? ""
    } else {
      background = focusSurface ?? chrome["main"] ?? ""
    }
    return ResolvedPalette(
      accent: chrome["accent"] ?? "",
      accentStrong: chrome["accent-strong"] ?? "",
      background: background,
      chromeSurface: chrome["panel"] ?? "",
      headerSurface: chrome["rail"] ?? "",
      headerText: chrome["tx"] ?? "",
      inactive: chrome["tx3"] ?? "",
      listSurface: list["sb"] ?? "",
      listText: list["tx"] ?? "",
      listTextMuted: list["tx2"] ?? "",
      onAccent: chrome["on-accent"] ?? "",
      scheme: chrome["color-scheme"] ?? "",
      text: chrome["tx"] ?? "",
      textMuted: chrome["tx2"] ?? "",
      chatColors: readChatColors(content: content, navigation: list)
    )
  }

  private static func documentLayer(for look: Look) -> [String: String] {
    var layers: [[String: String]] = [catalog.root]
    if let custom = look.custom {
      var layer = custom.colors
      layer["color-scheme"] = custom.appearance
      layers.append(layer)
    } else if look.applied == "organization", let org = look.organization {
      var layer = org.tokens
      layer["color-scheme"] = org.colorScheme
      layers.append(layer)
    } else if look.applied == "nebula" {
      if look.single && look.familyView == nil {
        layers.append(catalog.nebulaPhone)
        if look.dark { layers.append(catalog.nebulaPhoneDark) }
      }
    } else if let builtIn = catalog.themes[look.applied] {
      layers.append(builtIn)
    }
    if look.familyView != nil {
      layers.append(look.dark ? catalog.familyDark : catalog.family)
      layers.append(["rail": "var(--main)", "sb": "var(--main)"])
    }
    var merged: [String: String] = [:]
    for layer in layers {
      for (key, value) in layer { merged[key] = value }
    }
    var resolved: [String: String] = [:]
    for key in merged.keys {
      resolved[key] = resolveVar(merged[key] ?? "", in: merged, depth: 0)
    }
    return resolved
  }

  private static func navigationLayer(for look: Look) -> [String: String]? {
    if look.familyView != nil { return nil }
    if look.focus { return catalog.focusChrome }
    if let custom = look.custom {
      var layer = custom.navColors ?? custom.colors
      layer["color-scheme"] = custom.navAppearance ?? custom.appearance
      return layer
    }
    if look.applied == "nebula" && look.single { return nil }
    return catalog.navigation[look.applied]
  }

  private static func applyLayer(_ layer: [String: String], over root: [String: String]) -> [String: String] {
    var result = root
    for (key, value) in layer {
      result[key] = resolveVar(value, in: root, depth: 0)
    }
    return result
  }

  private static func resolveVar(_ text: String, in map: [String: String], depth: Int) -> String {
    guard depth < 8, text.contains("var(--"), let regex = varRegex else { return text }
    var current = text
    let matches = regex.matches(in: current, range: NSRange(current.startIndex..., in: current)).reversed()
    for match in matches {
      guard let whole = Range(match.range, in: current),
            let nameRange = Range(match.range(at: 1), in: current) else { continue }
      let name = String(current[nameRange])
      let target = resolveVar(map[name] ?? "", in: map, depth: depth + 1)
      current.replaceSubrange(whole, with: target)
    }
    return current
  }

  private static func readChatColors(content: [String: String], navigation: [String: String]) -> [String: String] {
    let lnk = (content["lnk"] ?? "").isEmpty ? (content["accent-strong"] ?? "") : (content["lnk"] ?? "")
    return [
      "surface": content["main"] ?? "", "text": content["tx"] ?? "", "textMuted": content["tx2"] ?? "",
      "divider": content["line"] ?? "", "controlSurface": content["overlay-weak"] ?? "",
      "controlPressed": content["overlay-strong"] ?? "", "scrim": content["scrim"] ?? "",
      "link": lnk, "danger": content["danger-text"] ?? "", "warning": content["warning-text"] ?? "",
      "contentAccent": content["accent"] ?? "", "contentOnAccent": content["on-accent"] ?? "",
      "contentSelection": content["accent-soft"] ?? "", "selection": navigation["accent-soft"] ?? "",
      "navDanger": navigation["danger-text"] ?? "", "navWarning": navigation["warning-text"] ?? "",
      "navDivider": navigation["line"] ?? "", "navControlSurface": navigation["overlay-weak"] ?? "",
      "navControlPressed": navigation["overlay-strong"] ?? "",
      "success": content["success"] ?? "", "warningFill": content["warning"] ?? "",
      "dangerFill": content["danger"] ?? "", "navSuccess": navigation["success"] ?? "",
      "navWarningFill": navigation["warning"] ?? "", "navDangerFill": navigation["danger"] ?? "",
      "navDangerSoft": navigation["danger-soft"] ?? "", "navMuted": navigation["muted"] ?? "",
    ]
  }

  public static func parseUploadedTheme(_ raw: JSONValue) -> UploadedTheme? {
    let id = raw["id"].text
    let manifest = raw["manifest"]
    let appearance = manifest["appearance"].text
    guard !id.isEmpty, appearance == "light" || appearance == "dark" else { return nil }
    let colors = parseColorMap(manifest["colors"])
    guard !colors.isEmpty else { return nil }
    let nav = manifest["navigation"]
    let navApp = nav["appearance"].stringValue
    let navColors = nav["colors"].isNull ? nil : parseColorMap(nav["colors"])
    let logo = raw["logos"]["team"]["data"].stringValue
    return UploadedTheme(
      id: id, appearance: appearance, colors: colors,
      navAppearance: navApp, navColors: navColors, teamLogoBase64: logo
    )
  }

  private static func parseColorMap(_ value: JSONValue) -> [String: String] {
    var out: [String: String] = [:]
    for (key, item) in value.objectValue {
      if let str = item.stringValue {
        out[key] = str
      } else if let hex = item["hex"].stringValue, let alpha = item["alpha"].doubleValue,
                let rgb = ThemeColorMath.parseRGB(hex) {
        out[key] = "rgba(\(Int(round(rgb.r * 255))),\(Int(round(rgb.g * 255))),\(Int(round(rgb.b * 255))),\(alpha))"
      }
    }
    return out
  }

  public static func evaluateOrganizationTheme(_ raw: JSONValue) -> EvaluatedOrgTheme? {
    let appearance = raw["appearance"].text
    let accent = raw["accent"].text.lowercased()
    let surface = raw["surface"].text.lowercased()
    let sidebarRaw = raw["sidebar"].stringValue?.lowercased()
    guard (appearance == "light" || appearance == "dark"),
          ThemeColorMath.isSixDigitHex(accent), ThemeColorMath.isSixDigitHex(surface) else { return nil }
    let sidebarSeed = sidebarRaw.flatMap { ThemeColorMath.isSixDigitHex($0) ? $0 : nil }
    let tokens = ThemeColorMath.deriveOrgTokens(
      dark: appearance == "dark", accent: accent, surface: surface, sidebarSeed: sidebarSeed
    )
    return EvaluatedOrgTheme(colorScheme: appearance, tokens: tokens)
  }
}

/// OKLCH + WCAG 2.x colour math matching `packages/schemas/src/colour.ts` and `native-readable-foreground.ts`.
public enum ThemeColorMath {
  public struct RGB { public let r, g, b, a: Double }
  public struct OKLCH { public let l, c, h: Double }

  public static func isSixDigitHex(_ value: String) -> Bool {
    guard value.count == 7, value.hasPrefix("#") else { return false }
    return value.dropFirst().allSatisfy { $0.isHexDigit }
  }

  public static func parseRGB(_ input: String) -> RGB? {
    let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.hasPrefix("#") {
      let body = String(trimmed.dropFirst())
      let hex: String
      if body.count == 3 || body.count == 4 {
        hex = body.map { String(repeating: $0, count: 2) }.joined()
      } else {
        hex = body
      }
      guard (hex.count == 6 || hex.count == 8), let val = UInt64(hex, radix: 16) else { return nil }
      let rgb = hex.count == 8 ? val >> 8 : val
      let alpha = hex.count == 8 ? Double(val & 255) / 255.0 : 1.0
      return RGB(
        r: Double((rgb >> 16) & 255) / 255.0,
        g: Double((rgb >> 8) & 255) / 255.0,
        b: Double(rgb & 255) / 255.0, a: alpha
      )
    }
    if trimmed.lowercased().hasPrefix("rgb") {
      let nums = trimmed.components(separatedBy: CharacterSet(charactersIn: "0123456789.").inverted)
        .compactMap(Double.init)
      guard nums.count >= 3 else { return nil }
      return RGB(r: nums[0] / 255.0, g: nums[1] / 255.0, b: nums[2] / 255.0, a: nums.count > 3 ? nums[3] : 1.0)
    }
    return nil
  }

  public static func readableForeground(on background: String, preferred: String, fallback: String) -> String {
    guard let bg = parseRGB(background) else { return preferred }
    if let pref = parseRGB(preferred), contrast(bg, pref) >= 4.5 { return preferred }
    if let alt = parseRGB(fallback), contrast(bg, alt) >= 4.5 { return fallback }
    return luminance(bg) > 0.179 ? "#141414" : "#ffffff"
  }

  public static func isLightColor(_ value: String) -> Bool {
    guard let rgb = parseRGB(value) else { return false }
    return luminance(rgb) > 0.179
  }

  private static func toLinear(_ c: Double) -> Double {
    c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
  }

  private static func toGamma(_ c: Double) -> Double {
    c <= 0.0031308 ? 12.92 * c : 1.055 * pow(max(0, c), 1.0 / 2.4) - 0.055
  }

  private static func luminance(_ rgb: RGB) -> Double {
    0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b)
  }

  public static func contrast(_ a: RGB, _ b: RGB) -> Double {
    let ya = luminance(a)
    let yb = luminance(b)
    return (max(ya, yb) + 0.05) / (min(ya, yb) + 0.05)
  }

  private static func contrastHex(_ a: String, _ b: String) -> Double {
    guard let ra = parseRGB(a), let rb = parseRGB(b) else { return 1 }
    return contrast(ra, rb)
  }

  private static func hexToOKLCH(_ hex: String) -> OKLCH {
    guard let rgb = parseRGB(hex) else { return OKLCH(l: 0.5, c: 0, h: 0) }
    let r = toLinear(rgb.r), g = toLinear(rgb.g), b = toLinear(rgb.b)
    let l2 = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    let m2 = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    let s2 = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
    let l = 0.2104542553 * l2 + 0.793617785 * m2 - 0.0040720468 * s2
    let a = 1.9779984951 * l2 - 2.428592205 * m2 + 0.4505937099 * s2
    let labB = 0.0259040371 * l2 + 0.7827717662 * m2 - 0.808675766 * s2
    let c = sqrt(a * a + labB * labB)
    let h = ((atan2(labB, a) * 180.0 / .pi) + 360.0).truncatingRemainder(dividingBy: 360.0)
    return OKLCH(l: l, c: c, h: h)
  }

  private static func setOKLCH(_ l: Double, _ c: Double, _ h: Double) -> String {
    let light = min(1, max(0, l))
    let rad = h * .pi / 180.0
    var chroma = max(0, c)
    while chroma > 0 {
      if let hex = tryOKLabToHex(l: light, a: cos(rad) * chroma, b: sin(rad) * chroma) { return hex }
      chroma -= 0.005
    }
    return tryOKLabToHex(l: light, a: 0, b: 0) ?? "#808080"
  }

  private static func tryOKLabToHex(l: Double, a: Double, b: Double) -> String? {
    let l2 = l + 0.3963377774 * a + 0.2158037573 * b
    let m2 = l - 0.1055613458 * a - 0.0638541728 * b
    let s2 = l - 0.0894841775 * a - 1.291485548 * b
    let ll = l2 * l2 * l2, mm = m2 * m2 * m2, ss = s2 * s2 * s2
    let r = 4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss
    let g = -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss
    let bl = -0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss
    let eps = 1e-6
    guard r >= -eps && r <= 1 + eps && g >= -eps && g <= 1 + eps && bl >= -eps && bl <= 1 + eps else { return nil }
    let cr = Int(round(min(1, max(0, toGamma(r))) * 255))
    let cg = Int(round(min(1, max(0, toGamma(g))) * 255))
    let cb = Int(round(min(1, max(0, toGamma(bl))) * 255))
    return String(format: "#%02x%02x%02x", cr, cg, cb)
  }

  private static func solve(
    _ startL: Double, _ dir: Double, _ targets: [String], _ floor: Double, _ c: Double, _ h: Double
  ) -> String {
    var candidate = setOKLCH(startL, c, h)
    for step in 0..<40 {
      let worst = targets.map { contrastHex(candidate, $0) }.min() ?? 1
      if worst >= floor { return candidate }
      let nextL = startL + dir * 0.02 * Double(step + 1)
      if nextL <= 0 || nextL >= 1 { return candidate }
      candidate = setOKLCH(nextL, c, h)
    }
    return candidate
  }

  private static func alphaHex(_ hex: String, _ a: Double) -> String {
    guard let rgb = parseRGB(hex) else { return hex }
    return "rgba(\(Int(round(rgb.r * 255))),\(Int(round(rgb.g * 255))),\(Int(round(rgb.b * 255))),\(a))"
  }

  public static func deriveOrgTokens(
    dark: Bool, accent: String, surface: String, sidebarSeed: String?
  ) -> [String: String] {
    let s = hexToOKLCH(surface), a = hexToOKLCH(accent)
    let sidebar = sidebarSeed ?? (dark
      ? setOKLCH(s.l - 0.02, min(0.04, max(a.c * 0.4, 0.015)), a.h)
      : setOKLCH(min(1, s.l + 0.02), min(0.01, s.c), a.h))
    let sb = hexToOKLCH(sidebar)
    let hue = (sidebarSeed != nil && sb.c >= 0.01) ? sb.h : a.h
    let rail = dark
      ? setOKLCH(sb.l + 0.04, min(0.1, sb.c * 1.6 + 0.01), hue)
      : setOKLCH(sb.l - 0.04, min(0.04, sb.c * 1.6 + 0.01), hue)
    let panel = dark ? setOKLCH(s.l + 0.04, s.c, s.h) : setOKLCH(min(1, s.l + 0.02), s.c * 0.5, s.h)
    let targets = [surface, panel, sidebar, rail]
    let tx = dark ? solve(0.92, 1, [surface, panel], 7, 0.005, hue)
      : solve(0.23, -1, [surface, panel], 7, min(0.02, sb.c), hue)
    let tx2 = dark ? solve(0.83, 1, targets, 4.5, 0.01, hue) : solve(0.4, -1, targets, 4.5, 0.02, hue)
    let tx3 = dark ? solve(0.66, 1, targets, 4.5, 0.015, hue) : solve(0.53, -1, targets, 4.5, 0.02, hue)
    let accentHover = a.l >= 0.4 ? setOKLCH(a.l - 0.06, a.c, a.h) : setOKLCH(a.l + 0.06, a.c, a.h)
    let accentStrong = a.l >= 0.4 ? setOKLCH(a.l - 0.12, a.c, a.h) : setOKLCH(a.l + 0.12, a.c, a.h)
    let onAccent = contrastHex(accent, "#ffffff") >= 4.5 ? "#ffffff" : "#000000"
    let lnk = solve(a.l, dark ? 1 : -1, [surface, panel], 4.5, a.c, a.h)
    var tokens: [String: String] = [
      "rail": rail, "sb": sidebar, "sb-active": dark ? accentHover : accent,
      "ink": dark ? setOKLCH(0.24, min(0.04, max(0.012, sb.c)), hue) : tx,
      "muted": dark ? solve(0.56, 1, [surface], 3, 0.03, hue) : solve(0.55, -1, [surface], 3, 0.03, hue),
      "line": dark ? alphaHex(tx2, 0.16) : alphaHex(tx, 0.14),
      "main": surface, "panel": panel, "tx": tx, "tx2": tx2, "tx3": tx3, "lnk": lnk,
      "accent": accent, "accent-soft": alphaHex(accent, dark ? 0.16 : 0.12),
      "accent-hover": accentHover, "accent-strong": accentStrong, "on-accent": onAccent,
      "overlay-weak": dark ? "rgba(255,255,255,0.06)" : alphaHex(tx, 0.05),
      "overlay": dark ? "rgba(255,255,255,0.1)" : alphaHex(tx, 0.08),
      "overlay-strong": dark ? "rgba(255,255,255,0.2)" : alphaHex(tx, 0.14),
      "scrim": dark ? "rgba(0,0,0,0.2)" : alphaHex(tx, 0.18),
    ]
    for (k, v) in statusTokens(dark: dark) { tokens[k] = v }
    return tokens
  }

  private static func statusTokens(dark: Bool) -> [String: String] {
    if dark {
      return [
        "danger": "#ef4444", "danger-soft": "rgba(239,68,68,0.12)", "danger-text": "#fca5a5",
        "warning": "#f59e0b", "warning-text": "#fde68a", "success": "#22c55e",
      ]
    }
    return [
      "danger": "#dc2626", "danger-soft": "rgba(220,38,38,0.1)", "danger-text": "#b91c1c",
      "warning": "#d97706", "warning-text": "#92400e", "success": "#16a34a",
    ]
  }
}
