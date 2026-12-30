import NessieUI
import SwiftUI

/// T3 Code's own colours, letters and measurements. A coding session is drawn as T3 draws it, so its screens take
/// these instead of the app's theme (`docs/standards/mobile-design-system.md`, "Coding sessions"). The values are
/// those of T3's mobile app: `apps/mobile/generated-uniwind-default-theme-variables.json`.
struct T3Look: Equatable {
  enum Ink: CaseIterable {
    case screen, card, grouped, subtle, foreground, muted, tertiary, border, hairline, separator
    case primary, onPrimary, link, threadLink, file, prominent, warning, warningSoft, danger, dangerSoft, failure
    case bubble, bubbleInk, bubbleMuted, composer, composerEdge, glass, code, badge, badgeInk, chevron
    case sky, emerald, indigo, amber, fuchsia, rose

    fileprivate var css: (light: String, dark: String) {
      switch self {
      case .screen: ("#fcfcfc", "#0a0a0a")
      case .card, .code: ("#ffffff", "#111111")
      case .grouped: ("#f4f4f5", "#1a1b1b")
      case .subtle: ("#fafafa", "#111111")
      case .foreground, .prominent, .bubbleInk: ("#27272a", "#f5f5f5")
      case .muted: ("#6f6f79", "#838383")
      case .tertiary: ("#71717b", "#818181")
      case .border: ("#e4e4e7", "#191919")
      case .hairline: ("rgba(228,228,231,0.7)", "rgba(25,25,25,0.7)")
      case .separator: ("rgba(228,228,231,0.55)", "rgba(25,25,25,0.55)")
      case .primary: ("#1b4ed8", "#346bf1")
      case .onPrimary: ("#ffffff", "#ffffff")
      case .link: ("#1b4ed8", "#3b70f1")
      // T3's thread accent at its 5:1 contrast on the default chat and bubble surfaces.
      case .threadLink: ("#00726e", "#009c96")
      case .file: ("#0096af", "#0096af")
      case .warning: ("#bb4d00", "#ffb900")
      case .warningSoft: ("#fcf4e8", "#312108")
      case .danger: ("#c10007", "#ff6467")
      case .dangerSoft: ("#fcebec", "#301214")
      case .failure: ("#e11d48", "#e11d48")
      case .bubble: ("#efeff1", "#161616")
      case .bubbleMuted: ("rgba(39,39,42,0.78)", "rgba(245,245,245,0.78)")
      case .composer: ("rgba(255,255,255,0.94)", "rgba(26,27,27,0.9)")
      case .composerEdge: ("rgba(228,228,231,0.8)", "rgba(25,25,25,0.8)")
      case .glass: ("rgba(255,255,255,0.74)", "rgba(17,17,17,0.74)")
      case .badge: ("#e4e4e7", "#454545")
      case .badgeInk: ("#171717", "#ffffff")
      case .chevron: ("rgba(113,113,123,0.42)", "rgba(129,129,129,0.42)")
      case .sky: ("#0284c7", "#38bdf8")
      case .emerald: ("#047857", "#6ee7b7")
      case .indigo: ("#4f46e5", "#a5b4fc")
      case .amber: ("#b45309", "#fcd34d")
      case .fuchsia: ("#c026d3", "#e879f9")
      case .rose: ("#e11d48", "#fb7185")
      }
    }
  }

  /// T3's type scale: the size of the letters and the height of their line.
  enum Size {
    case micro, tiny, small, label, body, title, heading, display

    var points: (letters: CGFloat, line: CGFloat) {
      switch self {
      case .micro: (11, 14)
      case .tiny: (12, 16)
      case .small: (13, 17)
      case .label: (14, 19)
      case .body: (16, 23)
      case .title: (18, 23)
      case .heading: (21, 28)
      case .display: (26, 32)
      }
    }
  }

  let dark: Bool
  /// How much larger or smaller the reader has set the device's text, with the steps T3's app uses.
  let scale: CGFloat

  init(dark: Bool, text: DynamicTypeSize = .large) {
    self.dark = dark
    scale = switch text {
    case .xSmall: 0.823
    case .small: 0.882
    case .medium: 0.941
    case .large: 1
    case .xLarge: 1.118
    case .xxLarge: 1.235
    case .xxxLarge: 1.353
    case .accessibility1: 1.786
    case .accessibility2: 2.143
    case .accessibility3: 2.643
    case .accessibility4: 3.143
    case .accessibility5: 3.571
    @unknown default: 1
    }
  }

  private static let colours: [[Ink: Color]] = [false, true].map { dark in
    Dictionary(uniqueKeysWithValues: Ink.allCases.map { ink in
      (ink, NessieColor.css(dark ? ink.css.dark : ink.css.light) ?? .primary)
    })
  }

  subscript(_ ink: Ink) -> Color { Self.colours[dark ? 1 : 0][ink] ?? .primary }

  func font(_ size: Size, _ weight: Font.Weight = .regular, mono: Bool = false) -> Font {
    .system(size: size.points.letters * scale, weight: weight, design: mono ? .monospaced : .default)
  }

  /// What a line of these letters lacks to stand as tall as T3's.
  func leading(_ size: Size) -> CGFloat {
    max(0, (size.points.line - size.points.letters * 1.193) * scale)
  }
}

private struct T3LookKey: EnvironmentKey {
  static let defaultValue = T3Look(dark: false)
}

extension EnvironmentValues {
  var t3Look: T3Look {
    get { self[T3LookKey.self] }
    set { self[T3LookKey.self] = newValue }
  }
}

private struct T3Surface: ViewModifier {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.dynamicTypeSize) private var text

  func body(content: Content) -> some View {
    let look = T3Look(dark: palette.scheme == .dark, text: text)
    content.environment(\.t3Look, look).tint(look[.link])
  }
}

private struct T3Text: ViewModifier {
  @Environment(\.t3Look) private var look
  let size: T3Look.Size
  let weight: Font.Weight
  let ink: T3Look.Ink
  let mono: Bool

  func body(content: Content) -> some View {
    let leading = look.leading(size)
    content.font(look.font(size, weight, mono: mono)).foregroundStyle(look[ink])
      .lineSpacing(leading).padding(.vertical, leading / 2)
  }
}

extension View {
  /// Gives the views inside T3's look, in the light or dark form of the app's own theme.
  func t3Surface() -> some View { modifier(T3Surface()) }

  func t3Text(
    _ size: T3Look.Size, _ weight: Font.Weight = .regular, _ ink: T3Look.Ink = .foreground, mono: Bool = false
  ) -> some View {
    modifier(T3Text(size: size, weight: weight, ink: ink, mono: mono))
  }

  /// The glass T3's bars, pills and composer are made of; a tinted material before iOS 26.
  @ViewBuilder func t3Glass<Outline: InsettableShape>(
    _ look: T3Look, in shape: Outline, tint: T3Look.Ink = .glass
  ) -> some View {
    if #available(iOS 26.0, *) {
      glassEffect(.regular.tint(look[tint].opacity(0.6)).interactive(), in: shape)
    } else {
      background(look[tint], in: shape).background(.ultraThinMaterial, in: shape)
        .overlay { shape.strokeBorder(look[.composerEdge], lineWidth: 1) }
        .shadow(color: .black.opacity(look.dark ? 0.3 : 0.08), radius: 12, y: 4)
    }
  }
}
