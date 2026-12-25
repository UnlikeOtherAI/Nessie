import SwiftUI

/// A state in a word: “Draft”, “Needs you”, “Connected”. The tone says what the state means.
public struct NessiePill: View {
  @Environment(\.nessiePalette) private var palette
  private let text: String
  private let tone: NessieTone
  private let icon: NessieIconName?
  private let outlined: Bool
  private let stage: NessieStage?

  /// A stage's name with its mark, in the stage's own colour.
  public init(_ text: String, stage: NessieStage) {
    self.text = text
    self.tone = stage.tone
    self.icon = nil
    self.outlined = false
    self.stage = stage
  }

  /// `outlined` is for a state nobody has confirmed: unknown, not checked yet.
  public init(_ text: String, tone: NessieTone = .neutral, icon: NessieIconName? = nil, outlined: Bool = false) {
    self.text = text
    self.tone = tone
    self.icon = icon
    self.outlined = outlined
    self.stage = nil
  }

  public var body: some View {
    HStack(spacing: NessieSpace.s4) {
      if let icon { NessieIcon(icon, size: .sm) }
      if let stage { NessieStageMark(stage, size: .sm) }
      Text(text)
    }
    .nessieText(.captionStrong)
    .foregroundStyle(stage?.color.flatMap(NessieColor.css) ?? tone.text(palette))
    .padding(.horizontal, NessieSpace.s8)
    .padding(.vertical, NessieSpace.s2)
    .background(outlined ? Color.clear : soft, in: Capsule())
    .overlay {
      if outlined { Capsule().strokeBorder(palette.border, lineWidth: NessieSize.borderWidth) }
    }
    .fixedSize(horizontal: false, vertical: true)
  }

  private var soft: Color {
    stage?.color.flatMap(NessieColor.css)?.opacity(NessieOpacity.tint) ?? tone.soft(palette)
  }
}

/// A count on a tab, a row or an icon: unread, waiting, new.
public struct NessieBadge: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieStrings) private var strings
  private let count: Int
  private let tone: NessieTone
  private let limit: Int

  /// Counts above `limit` read as “99+”. `neutral` is for a count that asks for nothing.
  public init(_ count: Int, tone: NessieTone = .accent, limit: Int = 99) {
    self.count = count
    self.tone = tone
    self.limit = limit
  }

  public var body: some View {
    Text(count > limit ? String(format: strings.countOverflow, limit) : String(count))
      .nessieText(.micro)
      .monospacedDigit()
      .foregroundStyle(tone == .neutral ? palette.ink : palette.onAccent)
      .padding(.horizontal, NessieSpace.s6)
      .frame(minWidth: NessieSize.badge, minHeight: NessieSize.badge)
      .background(tone == .neutral ? palette.surfacePressed : tone.fill(palette), in: Capsule())
  }
}

/// A small filled circle: unread, presence, a live state. Give it a label when it is the only sign.
public struct NessieDot: View {
  @Environment(\.nessiePalette) private var palette
  private let tone: NessieTone
  private let person: NessiePersonTone?
  private let label: String?

  public init(_ tone: NessieTone = .accent, label: String? = nil) {
    self.tone = tone
    self.person = nil
    self.label = label
  }

  /// A person's own colour.
  public init(person: NessiePersonTone, label: String? = nil) {
    self.tone = .neutral
    self.person = person
    self.label = label
  }

  public var body: some View {
    Circle().fill(person?.color ?? tone.fill(palette))
      .frame(width: NessieSize.dot, height: NessieSize.dot)
      .accessibilityLabel(label ?? "")
      .accessibilityHidden(label == nil)
  }
}

/// A hairline between rows or regions. Depth on a page comes from these and from spacing, never from nested cards.
public struct NessieDivider: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.displayScale) private var displayScale
  private let inset: CGFloat

  /// `inset` leaves room for a row's leading icon or avatar.
  public init(inset: CGFloat = 0) { self.inset = inset }

  public var body: some View {
    Rectangle().fill(palette.divider)
      .frame(height: 1 / max(displayScale, 1))
      .padding(.leading, inset)
      .accessibilityHidden(true)
  }
}
