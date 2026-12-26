import NessieUI
import SwiftUI

/// The top of a screen: a quiet line, the title, and at most two things to do.
public struct FamHeader<Actions: View>: View {
  private let title: String
  private let eyebrow: String?
  private let actions: Actions

  public init(_ title: String, eyebrow: String? = nil, @ViewBuilder actions: () -> Actions) {
    self.title = title
    self.eyebrow = eyebrow
    self.actions = actions()
  }

  public var body: some View {
    HStack(spacing: FamSpace.inner) {
      VStack(alignment: .leading, spacing: FamSpace.hair) {
        if let eyebrow, !eyebrow.isEmpty { Text(eyebrow).famText(.note, \.inkMuted) }
        Text(title).famText(.title, \.ink).accessibilityAddTraits(.isHeader)
          .fixedSize(horizontal: false, vertical: true)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      actions
    }
    .frame(minHeight: 44)
  }
}

extension FamHeader where Actions == EmptyView {
  public init(_ title: String, eyebrow: String? = nil) {
    self.init(title, eyebrow: eyebrow) { EmptyView() }
  }
}

/// A heading, what it leads to, and its content on the page itself.
public struct FamSection<Trailing: View, Content: View>: View {
  private let title: String?
  private let trailing: Trailing
  private let content: Content

  public init(_ title: String? = nil, @ViewBuilder trailing: () -> Trailing, @ViewBuilder content: () -> Content) {
    self.title = title
    self.trailing = trailing()
    self.content = content()
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if let title {
        HStack(spacing: FamSpace.inner) {
          Text(title).famText(.section, \.ink).accessibilityAddTraits(.isHeader)
            .frame(maxWidth: .infinity, alignment: .leading)
          trailing
        }
        .frame(minHeight: 32)
      }
      content
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}

extension FamSection where Trailing == EmptyView {
  public init(_ title: String? = nil, @ViewBuilder content: () -> Content) {
    self.init(title, trailing: { EmptyView() }, content: content)
  }
}

/// A few words that lead somewhere.
public struct FamLink: View {
  @Environment(\.famView) private var view
  private let title: String
  private let action: () -> Void

  public init(_ title: String, action: @escaping () -> Void) {
    self.title = title
    self.action = action
  }

  public var body: some View {
    Button(action: action) {
      Text(title).famText(.note, \.link, weight: .medium).multilineTextAlignment(.leading)
        // The words are small; what can be pressed around them is not.
        .padding(.vertical, (view.press - 19) / 2).contentShape(Rectangle())
        .padding(.vertical, (19 - view.press) / 2)
    }
    .buttonStyle(.nessieFade)
  }
}

/// A plain sentence where there is nothing to list.
public struct FamQuiet: View {
  private let text: String

  public init(_ text: String) { self.text = text }

  public var body: some View {
    Text(text).famText(.body, \.inkMuted).fixedSize(horizontal: false, vertical: true)
  }
}

public enum FamButtonTone: String, CaseIterable, Sendable {
  /// The one thing a screen is for.
  case action
  /// Something that waits on the reader.
  case strong
  /// Anything else.
  case quiet
  case danger
}

public struct FamButton: View {
  @Environment(\.famPalette) private var palette
  @Environment(\.famView) private var view
  @Environment(\.isEnabled) private var isEnabled
  @ScaledMetric(relativeTo: .body) private var unit: CGFloat = 1
  private let title: String
  private let icon: NessieIconName?
  private let tone: FamButtonTone
  private let isCompact: Bool
  private let isWide: Bool
  private let action: () -> Void

  public init(
    _ title: String, icon: NessieIconName? = nil, tone: FamButtonTone = .action, isCompact: Bool = false,
    isWide: Bool = false, action: @escaping () -> Void
  ) {
    self.title = title
    self.icon = icon
    self.tone = tone
    self.isCompact = isCompact
    self.isWide = isWide
    self.action = action
  }

  private var colours: (fill: Color, ink: Color) {
    switch tone {
    case .action: return (palette.action, palette.onAction)
    case .strong: return (palette.ink, palette.onInk)
    case .quiet: return (palette.surface, palette.ink)
    case .danger: return (palette.dangerSoft, palette.danger)
    }
  }

  public var body: some View {
    let height = isCompact ? 36 * unit : view.press
    Button(action: action) {
      HStack(spacing: 6) {
        if let icon { NessieIcon(icon, size: .sm) }
        Text(title).famText(isCompact ? .strong : .item, weight: .semibold).multilineTextAlignment(.center)
      }
      .foregroundStyle(colours.ink)
      .padding(.horizontal, isCompact ? 14 : 18)
      .padding(.vertical, FamSpace.tight)
      .frame(maxWidth: isWide ? .infinity : nil, minHeight: height)
      .background(colours.fill, in: RoundedRectangle(cornerRadius: FamRadius.button, style: .continuous))
      .frame(minHeight: max(height, isCompact ? 0 : view.press))
      .contentShape(Rectangle().inset(by: min(0, (height - view.press) / 2)))
    }
    .buttonStyle(.nessieFade)
    .opacity(isEnabled ? 1 : 0.5)
  }
}

/// One icon to press.
public struct FamRoundButton: View {
  public enum Tone: Sendable { case plain, action, soft }

  @Environment(\.famPalette) private var palette
  @Environment(\.isEnabled) private var isEnabled
  @ScaledMetric(relativeTo: .body) private var unit: CGFloat = 1
  private let icon: NessieIconName
  private let label: String
  private let tone: Tone
  private let action: () -> Void

  public init(_ icon: NessieIconName, label: String, tone: Tone = .plain, action: @escaping () -> Void) {
    self.icon = icon
    self.label = label
    self.tone = tone
    self.action = action
  }

  public var body: some View {
    let ink = tone == .action ? palette.onAction : tone == .soft ? palette.link : palette.ink
    let fill = tone == .action ? palette.action : tone == .soft ? palette.actionSoft : .clear
    let side = (tone == .action ? 36 : 40) * unit
    Button(action: action) {
      NessieIcon(icon, size: .md).foregroundStyle(ink)
        .frame(width: side, height: side)
        .background(fill, in: Circle())
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
    .opacity(isEnabled ? 1 : 0.5)
    .accessibilityLabel(label)
  }
}

/// Somebody of the family as every part draws them.
public struct FamPerson: Identifiable, Equatable {
  public let id: String
  public let name: String
  public let colour: FamPersonColour
  public let picture: Image?
  /// The whole family rather than one person.
  public let isFamily: Bool

  public init(id: String, name: String, colour: FamPersonColour, picture: Image? = nil, isFamily: Bool = false) {
    self.id = id
    self.name = name
    self.colour = colour
    self.picture = picture
    self.isFamily = isFamily
  }

  /// A family shares its surname, so the first name's letter alone tells people apart.
  var letter: String {
    name.first { $0.isLetter || $0.isNumber }.map { String($0).uppercased() } ?? ""
  }
}

/// A person: their picture, or their letter in their colour.
public struct FamDisc: View {
  public enum Size: Sendable {
    case small, regular, large, hero

    var points: CGFloat {
      switch self {
      case .small: return FamSize.discSmall
      case .regular: return FamSize.disc
      case .large: return FamSize.discLarge
      case .hero: return FamSize.discHero
      }
    }
  }

  static let mostGrowth: CGFloat = 1.6

  @Environment(\.famPalette) private var palette
  @ScaledMetric(relativeTo: .body) private var unit: CGFloat = 1
  private let person: FamPerson
  private let size: Size

  public init(_ person: FamPerson, size: Size = .regular) {
    self.person = person
    self.size = size
  }

  public var body: some View {
    let side = size.points * min(unit, Self.mostGrowth)
    let ink = person.colour.ink(palette)
    ZStack {
      palette.page
      ink.opacity(palette.tint + 0.04)
      if let picture = person.picture {
        picture.resizable().scaledToFill()
      } else if person.isFamily {
        NessieIcon(.users, size: size == .small ? .sm : .md).scaleEffect(0.86)
      } else {
        Text(person.letter).font(.system(size: side * 0.42, weight: .semibold))
      }
    }
    .foregroundStyle(ink)
    .frame(width: side, height: side)
    .clipShape(Circle())
    .accessibilityElement()
    .accessibilityLabel(person.name)
  }
}

/// Room as wide as a disc, which grows with the reader's text, for a picture that stands where a disc does.
private struct FamDiscRoom: ViewModifier {
  @ScaledMetric(relativeTo: .body) private var unit: CGFloat = 1
  let size: FamDisc.Size

  func body(content: Content) -> some View {
    let side = size.points * min(unit, FamDisc.mostGrowth)
    content.frame(width: side, height: side)
  }
}

public extension View {
  func famDiscRoom(_ size: FamDisc.Size) -> some View { modifier(FamDiscRoom(size: size)) }
}

/// Who something is for: overlapping discs, the rest counted.
public struct FamPeople: View {
  @Environment(\.famPalette) private var palette
  private let people: [FamPerson]
  private let size: FamDisc.Size
  private let most: Int

  public init(_ people: [FamPerson], size: FamDisc.Size = .regular, most: Int = 3) {
    self.people = people
    self.size = size
    self.most = most
  }

  public var body: some View {
    let rest = people.count - most
    HStack(spacing: -7) {
      ForEach(people.prefix(most)) { person in
        FamDisc(person, size: size).background(Circle().fill(palette.page).padding(-2))
      }
      if rest > 0 {
        Text(verbatim: "+\(rest)").famText(.small, \.inkMuted, weight: .semibold).padding(.leading, 12)
      }
    }
    .accessibilityElement()
    .accessibilityLabel(people.map(\.name).joined(separator: ", "))
  }
}

public enum FamNoticeTone: Sendable { case plain, alert, good, danger, info }

/// Something to know, with what can be done about it.
public struct FamNotice<Action: View>: View {
  @Environment(\.famPalette) private var palette
  private let text: String
  private let note: String?
  private let icon: NessieIconName?
  private let tone: FamNoticeTone
  private let action: Action

  public init(
    _ text: String, note: String? = nil, icon: NessieIconName? = nil, tone: FamNoticeTone = .plain,
    @ViewBuilder action: () -> Action
  ) {
    self.text = text
    self.note = note
    self.icon = icon
    self.tone = tone
    self.action = action()
  }

  private var colours: (fill: Color, mark: Color) {
    switch tone {
    case .plain: return (.clear, palette.inkMuted)
    case .info: return (palette.surface, palette.inkMuted)
    case .alert: return (palette.alertSoft, palette.alert)
    case .good: return (palette.goodSoft, palette.good)
    case .danger: return (palette.dangerSoft, palette.danger)
    }
  }

  public var body: some View {
    let shape = RoundedRectangle(cornerRadius: FamRadius.field, style: .continuous)
    HStack(spacing: FamSpace.inner) {
      if let icon { NessieIcon(icon, size: .md).foregroundStyle(colours.mark) }
      VStack(alignment: .leading, spacing: FamSpace.hair) {
        Text(text).famText(.body, \.ink)
        if let note, !note.isEmpty { Text(note).famText(.note, \.inkMuted) }
      }
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      action
    }
    .padding(.horizontal, 14)
    .padding(.vertical, FamSpace.inner)
    .background(colours.fill, in: shape)
    .overlay { if tone == .plain { shape.strokeBorder(palette.line, lineWidth: 1) } }
  }
}

extension FamNotice where Action == EmptyView {
  public init(_ text: String, note: String? = nil, icon: NessieIconName? = nil, tone: FamNoticeTone = .plain) {
    self.init(text, note: note, icon: icon, tone: tone) { EmptyView() }
  }
}

/// How much of today is done.
public struct FamProgress: View {
  @Environment(\.famPalette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  private let part: Double
  private let label: String

  /// `label` is spoken; the words beside the heading say the same.
  public init(_ part: Double, label: String) {
    self.part = min(max(part, 0), 1)
    self.label = label
  }

  public var body: some View {
    Capsule().fill(palette.surface)
      .overlay(alignment: .leading) {
        GeometryReader { room in Capsule().fill(palette.good).frame(width: room.size.width * part) }
      }
      .frame(height: 6)
      .animation(reduceMotion ? nil : .easeOut(duration: FamMotion.fold), value: part)
      .accessibilityElement()
      .accessibilityLabel(label)
  }
}

/// How many wait.
public struct FamBadge: View {
  @Environment(\.famPalette) private var palette
  private let count: Int
  private let isSmall: Bool

  public init(_ count: Int, isSmall: Bool = false) {
    self.count = count
    self.isSmall = isSmall
  }

  public var body: some View {
    Text(count > 99 ? "99+" : String(count))
      .font(.system(size: isSmall ? 11 : 12, weight: .semibold)).monospacedDigit()
      .foregroundStyle(palette.onAction)
      .padding(.horizontal, isSmall ? 5 : 7)
      .frame(minWidth: isSmall ? 17 : 22, minHeight: isSmall ? 17 : 22)
      .background(palette.action, in: Capsule())
  }
}

/// Nothing here yet, and what to do about it.
public struct FamEmpty<Action: View>: View {
  private let text: String
  private let title: String?
  private let icon: NessieIconName
  private let action: Action

  public init(_ text: String, title: String? = nil, icon: NessieIconName, @ViewBuilder action: () -> Action) {
    self.text = text
    self.title = title
    self.icon = icon
    self.action = action()
  }

  public var body: some View {
    VStack(spacing: 6) {
      NessieIcon(icon, size: .xl, role: .borderStrong).padding(.bottom, 6)
      if let title { Text(title).famText(.section, \.ink) }
      Text(text).famText(.body, \.inkMuted)
      action.padding(.top, FamSpace.small)
    }
    .multilineTextAlignment(.center)
    .frame(maxWidth: 360)
    .frame(maxWidth: .infinity)
    .padding(.vertical, 32)
  }
}

extension FamEmpty where Action == EmptyView {
  public init(_ text: String, title: String? = nil, icon: NessieIconName) {
    self.init(text, title: title, icon: icon) { EmptyView() }
  }
}
