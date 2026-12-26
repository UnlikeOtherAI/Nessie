import NessieUI
import SwiftUI

private struct FamPaletteKey: EnvironmentKey {
  static let defaultValue = FamPalette.day
}

private struct FamLongTimesKey: EnvironmentKey {
  static let defaultValue = false
}

private struct FamViewKey: EnvironmentKey {
  static let defaultValue = FamView.grownUp
}

extension EnvironmentValues {
  public var famPalette: FamPalette {
    get { self[FamPaletteKey.self] }
    set { self[FamPaletteKey.self] = newValue }
  }

  /// Whether a time says which half of the day it is in: "10:53 AM". Entries leave it room.
  public var famHasLongTimes: Bool {
    get { self[FamLongTimesKey.self] }
    set { self[FamLongTimesKey.self] = newValue }
  }

  /// Who is looking.
  public var famView: FamView {
    get { self[FamViewKey.self] }
    set { self[FamViewKey.self] = newValue }
  }
}

extension FamPalette {
  /// The family's design for the shared components: their colours and their shape. `people` is each
  /// person's own colour, by name.
  public func theme(people: [String: Color] = [:]) -> NessieTheme {
    var colours = NessieTheme.builtIn(isDark ? .dark : .light).content
    colours.surface = page
    colours.surfaceSunken = page
    colours.surfaceRaised = surface
    colours.surfacePressed = pressed
    colours.ink = ink
    colours.inkMuted = inkMuted
    colours.inkSubtle = inkMuted
    colours.border = line
    colours.borderStrong = mark
    colours.divider = line
    colours.accent = action
    colours.onAccent = onAction
    colours.accentSoft = actionSoft
    colours.link = link
    colours.success = good
    colours.successText = good
    colours.successSoft = goodSoft
    colours.warning = alert
    colours.warningText = alert
    colours.warningSoft = alertSoft
    colours.danger = danger
    colours.dangerText = danger
    colours.dangerSoft = dangerSoft
    colours.info = inkMuted
    colours.infoText = ink
    colours.infoSoft = surface
    colours.scrim = scrim
    colours.scheme = isDark ? .dark : .light
    var look = NessieLook()
    look.cardRadius = FamRadius.field
    look.controlRadius = FamRadius.button
    look.bubbleRadius = FamRadius.bubble
    look.margin = FamSpace.page
    look.isOpen = true
    look.people = people
    look.fonts = [
      .display: .title.weight(.semibold), .heading: .headline, .body: .callout, .bodyStrong: .callout.weight(.medium),
      .label: .footnote, .labelStrong: .footnote.weight(.semibold)
    ]
    return NessieTheme(content: colours, navigation: colours, bar: colours, look: look)
  }
}

extension FamView {
  /// How many steps of the device's text size this view reads larger than a grown-up's.
  var steps: Int {
    switch self {
    case .grownUp: return 0
    case .child: return 1
    case .young: return 2
    }
  }
}

extension DynamicTypeSize {
  func moved(by steps: Int) -> DynamicTypeSize {
    let sizes = DynamicTypeSize.allCases
    return sizes[min(max((sizes.firstIndex(of: self) ?? 0) + steps, 0), sizes.count - 1)]
  }
}

private struct FamAppearance: ViewModifier {
  @Environment(\.dynamicTypeSize) private var textSize
  @Environment(\.horizontalSizeClass) private var widthClass
  let palette: FamPalette
  let view: FamView
  let people: [String: Color]

  /// A child reads the same screens one step larger, a young child two: every measure that follows
  /// the text follows with it.
  private var larger: DynamicTypeSize { textSize.moved(by: view.steps) }

  private var theme: NessieTheme {
    var theme = palette.theme(people: people)
    if widthClass == .regular { theme.look.margin = FamSpace.page * 2 }
    return theme
  }

  func body(content: Content) -> some View {
    content
      .environment(\.famPalette, palette)
      .environment(\.famView, view)
      .nessieTheme(theme)
      .dynamicTypeSize(larger)
  }
}

extension View {
  /// Gives this view the family's design: its own parts and the shared ones.
  public func famAppearance(
    _ palette: FamPalette, view: FamView = .grownUp, people: [String: Color] = [:]
  ) -> some View {
    modifier(FamAppearance(palette: palette, view: view, people: people))
  }
}

private struct FamTextModifier: ViewModifier {
  @Environment(\.famPalette) private var palette
  @ScaledMetric private var size: CGFloat
  let type: FamType
  let colour: KeyPath<FamPalette, Color>?
  let weight: Font.Weight?

  init(_ type: FamType, _ colour: KeyPath<FamPalette, Color>?, weight: Font.Weight?) {
    self.type = type
    self.colour = colour
    self.weight = weight
    _size = ScaledMetric(wrappedValue: type.size, relativeTo: type.follows)
  }

  func body(content: Content) -> some View {
    let text = content.font(.system(size: size, weight: weight ?? type.weight)).tracking(type.tracking * size)
    if let colour { text.foregroundStyle(palette[keyPath: colour]) } else { text }
  }
}

extension View {
  /// Sets a type role and, when given, a colour. Every piece of text in a family part goes through this.
  public func famText(
    _ type: FamType, _ colour: KeyPath<FamPalette, Color>? = nil, weight: Font.Weight? = nil
  ) -> some View {
    modifier(FamTextModifier(type, colour, weight: weight))
  }
}

/// A surface that darkens a little under a finger.
public struct FamPressStyle: ButtonStyle {
  @Environment(\.famPalette) private var palette
  @Environment(\.isEnabled) private var isEnabled
  private let radius: CGFloat
  private let spread: CGFloat

  /// `spread` lets the pressed ground reach a little beyond the words, for a row with no edge.
  public init(radius: CGFloat = FamRadius.button, spread: CGFloat = 0) {
    self.radius = radius
    self.spread = spread
  }

  public func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .contentShape(Rectangle())
      .background {
        RoundedRectangle(cornerRadius: radius, style: .continuous)
          .fill(configuration.isPressed ? palette.pressed : .clear)
          .padding(.horizontal, -spread)
      }
      .opacity(isEnabled ? 1 : 0.5)
  }
}
