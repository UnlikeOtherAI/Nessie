import SwiftUI

public enum NessieIconButtonVariant: String, CaseIterable, Sendable {
  /// The icon alone. Bars, rows and toolbars.
  case plain
  /// The icon on a soft disc. An action that belongs to the content beside it.
  case tinted
  /// The icon on an accent disc. Send, or the one action of a compact control.
  case filled
}

/// A button that is only an icon. It always has a spoken label and a full-size touch target.
public struct NessieIconButton: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.isEnabled) private var isEnabled
  private let icon: NessieIconName
  private let label: String
  private let variant: NessieIconButtonVariant
  private let size: NessieButtonSize
  private let badge: Int?
  private let action: () -> Void

  public init(
    _ icon: NessieIconName, label: String, variant: NessieIconButtonVariant = .plain,
    size: NessieButtonSize = .regular, badge: Int? = nil, action: @escaping () -> Void
  ) {
    self.icon = icon
    self.label = label
    self.variant = variant
    self.size = size
    self.badge = badge
    self.action = action
  }

  private var foreground: Color {
    switch variant {
    case .plain: return palette.ink
    case .tinted: return palette.link
    case .filled: return palette.onAccent
    }
  }

  private var fill: Color {
    switch variant {
    case .plain: return .clear
    case .tinted: return palette.accentSoft
    case .filled: return palette.accent
    }
  }

  public var body: some View {
    let disc = size == .regular ? NessieSize.controlCompact : NessieSize.avatarSm
    Button(action: action) {
      NessieIcon(icon, size: size == .regular ? .lg : .md)
        .foregroundStyle(foreground)
        .frame(width: disc, height: disc)
        .background(fill, in: Circle())
        .overlay(alignment: .topTrailing) {
          if let badge, badge > 0 { NessieBadge(badge).offset(x: NessieSpace.s6, y: -NessieSpace.s4) }
        }
        .frame(minWidth: NessieSize.touchTarget, minHeight: NessieSize.touchTarget)
        .contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
    .opacity(isEnabled ? 1 : NessieOpacity.disabled)
    .accessibilityLabel(label)
  }
}

/// The floating action of a list: compose, add. One per screen, bottom trailing, above the tab bar.
public struct NessieFAB: View {
  @Environment(\.nessiePalette) private var palette
  private let icon: NessieIconName
  private let label: String
  private let title: String?
  private let action: () -> Void

  /// `title` extends the button with a word beside the icon.
  public init(_ icon: NessieIconName, label: String, title: String? = nil, action: @escaping () -> Void) {
    self.icon = icon
    self.label = label
    self.title = title
    self.action = action
  }

  public var body: some View {
    Button(action: action) {
      HStack(spacing: NessieSpace.s8) {
        NessieIcon(icon, size: .lg)
        if let title { Text(title).nessieText(.bodyStrong) }
      }
      .foregroundStyle(palette.onAccent)
      .padding(.horizontal, title == nil ? NessieSpace.s0 : NessieSpace.s20)
      .frame(minWidth: NessieSize.fab, minHeight: NessieSize.fab)
      .background(palette.accent, in: Capsule())
      .nessieElevation(.floating)
    }
    .buttonStyle(.nessieFade)
    .accessibilityLabel(label)
  }
}
