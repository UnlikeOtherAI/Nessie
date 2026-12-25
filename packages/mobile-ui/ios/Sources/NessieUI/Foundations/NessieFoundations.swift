import SwiftUI

// MARK: - Text

private struct NessieTextModifier: ViewModifier {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieLook) private var look
  let style: NessieTextStyle
  let role: NessieColorRole?

  func body(content: Content) -> some View {
    let font = look.fonts[style] ?? style.font
    if let role {
      content.font(font).foregroundStyle(palette[role])
    } else {
      content.font(font)
    }
  }
}

extension View {
  /// Sets a type role and, when given, a colour role. Every piece of text in a screen goes through this.
  public func nessieText(_ style: NessieTextStyle, _ role: NessieColorRole? = nil) -> some View {
    modifier(NessieTextModifier(style: style, role: role))
  }
}

// MARK: - Icons

public enum NessieIconSize: Sendable {
  case sm, md, lg, xl, hero

  var points: CGFloat {
    switch self {
    case .sm: return NessieSize.iconSm
    case .md: return NessieSize.iconMd
    case .lg: return NessieSize.iconLg
    case .xl: return NessieSize.iconXl
    case .hero: return NessieSize.iconHero
    }
  }
}

/// One icon from the shared vocabulary. Decorative unless given a label.
public struct NessieIcon: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieLook) private var look
  @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1
  private let name: NessieIconName
  private let size: NessieIconSize
  private let role: NessieColorRole?
  private let label: String?

  public init(_ name: NessieIconName, size: NessieIconSize = .md, role: NessieColorRole? = nil, label: String? = nil) {
    self.name = name
    self.size = size
    self.role = role
    self.label = label
  }

  public var body: some View {
    let side = size.points * min(scale, 1.4)
    let image = Image(systemName: name.symbol)
      .font(.system(size: side * 0.86, weight: look.isOpen ? .regular : .medium))
      .frame(width: side, height: side)
    Group {
      if let role { image.foregroundStyle(palette[role]) } else { image }
    }
    .accessibilityLabel(label ?? "")
    .accessibilityHidden(label == nil)
  }
}

// MARK: - Strings

/// The few words components say on their own. A host sets them once, in the app's language.
public struct NessieStrings: Equatable, Sendable {
  public var retry = "Try again"
  public var loadMore = "Load more"
  public var loading = "Loading"
  public var cancel = "Cancel"
  public var done = "Done"
  public var close = "Close"
  public var back = "Back"
  public var clear = "Clear"
  public var search = "Search"
  public var more = "More"
  public var previous = "Previous"
  public var next = "Next"
  public var saving = "Saving…"
  public var saved = "Saved"
  public var hue = "Hue"
  public var saturation = "Saturation"
  public var lightness = "Lightness"
  public var hexColour = "Hex colour"
  public var invalidColour = "Use a hex colour, such as #2563eb."
  public var pictureFailed = "Couldn’t load the picture"
  public var saveFailed = "Couldn’t save"
  public var required = "Required"
  public var show = "Show"
  public var hide = "Hide"
  public var remove = "Remove"
  public var send = "Send"
  public var decrease = "Decrease"
  public var increase = "Increase"
  /// `%1$d` is the page shown and `%2$d` the number of pages.
  public var pageOf = "Page %1$d of %2$d"
  /// `%d` is the largest count a badge spells out before it shows this.
  public var countOverflow = "%d+"

  public init() {}

  public func page(_ page: Int, of count: Int) -> String { String(format: pageOf, page, count) }
}

private struct NessieStringsKey: EnvironmentKey {
  static let defaultValue = NessieStrings()
}

extension EnvironmentValues {
  public var nessieStrings: NessieStrings {
    get { self[NessieStringsKey.self] }
    set { self[NessieStringsKey.self] = newValue }
  }
}

// MARK: - Surfaces, motion and press

extension Animation {
  /// The one curve transitions use, at a token duration.
  public static func nessie(_ duration: Double = NessieMotion.base) -> Animation {
    let curve = NessieMotion.curve
    return .timingCurve(curve.0, curve.1, curve.2, curve.3, duration: duration)
  }
}

private struct NessieAnimationModifier<Value: Equatable>: ViewModifier {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let duration: Double
  let value: Value

  func body(content: Content) -> some View {
    content.animation(reduceMotion ? nil : .nessie(duration), value: value)
  }
}

extension View {
  /// Animates changes of `value` with the shared curve, and not at all when the reader asked for less motion.
  public func nessieAnimation<Value: Equatable>(_ duration: Double = NessieMotion.base, value: Value) -> some View {
    modifier(NessieAnimationModifier(duration: duration, value: value))
  }

  /// Lifts a floating surface off the page.
  public func nessieElevation(_ elevation: NessieElevation) -> some View {
    shadow(color: .black.opacity(elevation.opacity), radius: elevation.blur / 2, x: 0, y: elevation.y)
  }

  /// Hides a view from layout and assistive technology when a condition holds.
  @ViewBuilder public func nessieHidden(_ hidden: Bool) -> some View {
    if hidden { self.hidden().accessibilityHidden(true) } else { self }
  }
}

extension Shape where Self == RoundedRectangle {
  /// A rounded rectangle at a token radius, with the continuous corners every surface uses.
  public static func nessie(_ radius: CGFloat = NessieRadius.lg) -> RoundedRectangle {
    RoundedRectangle(cornerRadius: radius, style: .continuous)
  }
}

/// Press feedback for a tappable area that is not a button shape: a row, a card, a tile.
public struct NessiePressableStyle: ButtonStyle {
  @Environment(\.nessiePalette) private var palette
  private let radius: CGFloat

  public init(radius: CGFloat = 0) { self.radius = radius }

  public func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .contentShape(Rectangle())
      .background(
        configuration.isPressed ? palette.surfacePressed : Color.clear, in: RoundedRectangle.nessie(radius))
  }
}

/// Press feedback for a mark with no surface of its own: an icon, a link, a chip.
public struct NessieFadeStyle: ButtonStyle {
  public init() {}

  public func makeBody(configuration: Configuration) -> some View {
    configuration.label.opacity(configuration.isPressed ? NessieOpacity.pressed : 1)
  }
}

extension ButtonStyle where Self == NessiePressableStyle {
  public static var nessiePressable: NessiePressableStyle { NessiePressableStyle() }
}

extension ButtonStyle where Self == NessieFadeStyle {
  public static var nessieFade: NessieFadeStyle { NessieFadeStyle() }
}

/// What a status means. Components map a tone to a palette's colours; a screen never picks the colours itself.
public enum NessieTone: String, CaseIterable, Sendable {
  case neutral, accent, info, success, warning, danger

  /// The fill that carries the tone: a dot, a bar, a filled button.
  public func fill(_ palette: NessiePalette) -> Color {
    switch self {
    case .neutral: return palette.inkSubtle
    case .accent: return palette.accent
    case .info: return palette.info
    case .success: return palette.success
    case .warning: return palette.warning
    case .danger: return palette.danger
    }
  }

  /// The tint behind toned text: a pill, a notice.
  public func soft(_ palette: NessiePalette) -> Color {
    switch self {
    case .neutral: return palette.surfaceRaised
    case .accent: return palette.accentSoft
    case .info: return palette.infoSoft
    case .success: return palette.successSoft
    case .warning: return palette.warningSoft
    case .danger: return palette.dangerSoft
    }
  }

  /// Text in the tone, readable on `soft` and on the surface.
  public func text(_ palette: NessiePalette) -> Color {
    switch self {
    case .neutral: return palette.inkMuted
    case .accent: return palette.link
    case .info: return palette.infoText
    case .success: return palette.successText
    case .warning: return palette.warningText
    case .danger: return palette.dangerText
    }
  }

  var icon: NessieIconName {
    switch self {
    case .neutral, .accent, .info: return .info
    case .success: return .checkCircle
    case .warning: return .warning
    case .danger: return .error
    }
  }
}
