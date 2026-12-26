import SwiftUI

/// Where a view is drawn. Each scope has its own palette, so a dark menu can sit beside a light page.
public enum NessieScope: String, CaseIterable, Sendable {
  /// The work surface: pages, forms, conversations.
  case content
  /// Menus and section lists.
  case navigation
  /// Top bars and tab bars.
  case bar
}

/// The colours of the three scopes, and the look they are drawn in. A host passes its own; `light` and `dark` are built in.
public struct NessieTheme: Equatable {
  public var content: NessiePalette
  public var navigation: NessiePalette
  public var bar: NessiePalette
  public var look: NessieLook

  public init(
    content: NessiePalette, navigation: NessiePalette, bar: NessiePalette, look: NessieLook = NessieLook()
  ) {
    self.content = content
    self.navigation = navigation
    self.bar = bar
    self.look = look
  }

  public func palette(_ scope: NessieScope) -> NessiePalette {
    switch scope {
    case .content: return content
    case .navigation: return navigation
    case .bar: return bar
    }
  }

  /// The built-in theme for a system appearance.
  public static func builtIn(_ scheme: ColorScheme) -> NessieTheme { scheme == .dark ? .dark : .light }
}

/// Reads CSS colours, the form a web host sends its theme in.
public enum NessieColor {
  /// The red, green and blue (0–1) and the alpha of a colour.
  public struct Components: Equatable, Sendable {
    public let red: Double
    public let green: Double
    public let blue: Double
    public let alpha: Double
  }

  /// The components of `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()` or `rgba()`; nil for anything else.
  public static func components(_ css: String) -> Components? {
    let text = css.trimmingCharacters(in: .whitespaces)
    if text.hasPrefix("#") {
      let raw = text.dropFirst()
      let hex = raw.count <= 4 ? raw.map { String(repeating: String($0), count: 2) }.joined() : String(raw)
      guard hex.count == 6 || hex.count == 8, let value = UInt64(hex, radix: 16) else { return nil }
      let rgb = hex.count == 8 ? value >> 8 : value
      return Components(
        red: Double((rgb >> 16) & 255) / 255, green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255,
        alpha: hex.count == 8 ? Double(value & 255) / 255 : 1
      )
    }
    guard text.hasPrefix("rgb"), let open = text.firstIndex(of: "("), let close = text.lastIndex(of: ")") else {
      return nil
    }
    let numbers = text[text.index(after: open)..<close].split(separator: ",").compactMap {
      Double($0.trimmingCharacters(in: .whitespaces))
    }
    guard numbers.count >= 3 else { return nil }
    return Components(
      red: numbers[0] / 255, green: numbers[1] / 255, blue: numbers[2] / 255, alpha: numbers.count > 3 ? numbers[3] : 1
    )
  }

  public static func css(_ css: String) -> Color? {
    components(css).map { Color(red: $0.red, green: $0.green, blue: $0.blue, opacity: $0.alpha) }
  }

  /// Whether a surface of this colour needs light ink (`.dark`) or dark ink (`.light`).
  public static func scheme(forSurface css: String) -> ColorScheme? {
    guard let color = components(css) else { return nil }
    func linear(_ value: Double) -> Double {
      value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
    }
    let luminance = 0.2126 * linear(color.red) + 0.7152 * linear(color.green) + 0.0722 * linear(color.blue)
    return luminance > 0.179 ? .light : .dark
  }
}

extension NessiePalette {
  /// A copy with some roles replaced by a host's CSS colours. A value that is not a colour changes nothing.
  /// A new `surface` also decides whether system controls draw light or dark.
  public func applying(_ css: [NessieColorRole: String]) -> NessiePalette {
    var copy = self
    for (role, value) in css {
      guard let color = NessieColor.css(value) else { continue }
      copy[role] = color
      if role == .surface, let scheme = NessieColor.scheme(forSurface: value) { copy.scheme = scheme }
    }
    return copy
  }
}

private struct NessieThemeKey: EnvironmentKey {
  static let defaultValue = NessieTheme.light
}

private struct NessiePaletteKey: EnvironmentKey {
  static let defaultValue = NessieTheme.light.content
}

private struct NessieScopeKey: EnvironmentKey {
  static let defaultValue = NessieScope.content
}

extension EnvironmentValues {
  /// The theme in force. Components read `nessiePalette`; a screen reads this only to switch scope.
  public var nessieTheme: NessieTheme {
    get { self[NessieThemeKey.self] }
    set { self[NessieThemeKey.self] = newValue }
  }

  /// The palette of the scope this view is drawn in.
  public var nessiePalette: NessiePalette {
    get { self[NessiePaletteKey.self] }
    set { self[NessiePaletteKey.self] = newValue }
  }

  public var nessieScope: NessieScope {
    get { self[NessieScopeKey.self] }
    set { self[NessieScopeKey.self] = newValue }
  }
}

private struct NessieScopeModifier: ViewModifier {
  @Environment(\.nessieTheme) private var theme
  let scope: NessieScope

  func body(content: Content) -> some View {
    let palette = theme.palette(scope)
    content
      .environment(\.nessiePalette, palette)
      .environment(\.nessieScope, scope)
      .environment(\.colorScheme, palette.scheme)
      .tint(palette.link)
      .foregroundStyle(palette.ink)
  }
}

extension View {
  /// Gives this view and everything inside it a theme, starting in the work-surface scope.
  public func nessieTheme(_ theme: NessieTheme) -> some View {
    modifier(NessieScopeModifier(scope: .content)).environment(\.nessieTheme, theme)
  }

  /// Draws this view and everything inside it with another scope's palette.
  public func nessieScope(_ scope: NessieScope) -> some View {
    modifier(NessieScopeModifier(scope: scope))
  }
}
