import SwiftUI

public enum NessieButtonVariant: String, CaseIterable, Sendable {
  /// The one action a screen is for. Accent fill. At most one per screen or sheet.
  case primary
  /// Any other action. Bordered.
  case secondary
  /// An action that belongs to the thing beside it. Soft accent fill.
  case tinted
  /// An action inside running content. Text only.
  case plain
}

public enum NessieButtonSize: String, CaseIterable, Sendable {
  case regular, compact
}

/// The look of `NessieButton`, for a `Button` whose label is more than a title and an icon.
public struct NessieButtonStyle: ButtonStyle {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieLook) private var look
  @Environment(\.isEnabled) private var isEnabled
  private let variant: NessieButtonVariant
  private let size: NessieButtonSize
  private let destructive: Bool
  private let fullWidth: Bool

  public init(
    _ variant: NessieButtonVariant = .secondary, size: NessieButtonSize = .regular,
    destructive: Bool = false, fullWidth: Bool = false
  ) {
    self.variant = variant
    self.size = size
    self.destructive = destructive
    self.fullWidth = fullWidth
  }

  private var foreground: Color {
    switch variant {
    case .primary: return palette.onAccent
    case .secondary: return destructive ? palette.dangerText : palette.ink
    case .tinted, .plain: return destructive ? palette.dangerText : palette.link
    }
  }

  private func fill(pressed: Bool) -> Color {
    switch variant {
    case .primary: return destructive ? palette.danger : palette.accent
    case .secondary:
      return pressed ? palette.surfacePressed : (look.isOpen ? palette.surfaceRaised : palette.surface)
    case .tinted: return destructive ? palette.dangerSoft : palette.accentSoft
    case .plain: return .clear
    }
  }

  public func makeBody(configuration: Configuration) -> some View {
    let height = size == .regular ? NessieSize.controlRegular : NessieSize.controlCompact
    let dimmed = configuration.isPressed && variant != .secondary
    configuration.label
      .nessieText(size == .regular ? .bodyStrong : .labelStrong)
      .foregroundStyle(foreground)
      .tint(foreground)
      .multilineTextAlignment(.center)
      .padding(.horizontal, variant == .plain ? NessieSpace.s4 : NessieSpace.s16)
      .frame(maxWidth: fullWidth ? .infinity : nil, minHeight: height)
      .background(fill(pressed: configuration.isPressed), in: RoundedRectangle.nessie(look.controlRadius))
      .overlay {
        if variant == .secondary && !look.isOpen {
          RoundedRectangle.nessie(look.controlRadius).strokeBorder(palette.border, lineWidth: NessieSize.borderWidth)
        }
      }
      .opacity(isEnabled ? (dimmed ? NessieOpacity.pressed : 1) : NessieOpacity.disabled)
      .frame(minHeight: NessieSize.touchTarget)
      .contentShape(Rectangle())
  }
}

/// A button with a title, an optional icon and a busy state.
public struct NessieButton: View {
  @Environment(\.nessieStrings) private var strings
  private let title: String
  private let icon: NessieIconName?
  private let variant: NessieButtonVariant
  private let size: NessieButtonSize
  private let destructive: Bool
  private let fullWidth: Bool
  private let isLoading: Bool
  private let action: () -> Void

  public init(
    _ title: String, icon: NessieIconName? = nil, variant: NessieButtonVariant = .secondary,
    size: NessieButtonSize = .regular, destructive: Bool = false, fullWidth: Bool = false,
    isLoading: Bool = false, action: @escaping () -> Void
  ) {
    self.title = title
    self.icon = icon
    self.variant = variant
    self.size = size
    self.destructive = destructive
    self.fullWidth = fullWidth
    self.isLoading = isLoading
    self.action = action
  }

  public var body: some View {
    Button(role: destructive ? .destructive : nil, action: action) {
      HStack(spacing: NessieSpace.s8) {
        if isLoading {
          ProgressView().controlSize(.small)
        } else if let icon {
          NessieIcon(icon, size: .sm)
        }
        Text(title)
      }
    }
    .buttonStyle(NessieButtonStyle(variant, size: size, destructive: destructive, fullWidth: fullWidth))
    .allowsHitTesting(!isLoading)
    .accessibilityValue(isLoading ? strings.loading : "")
    .nessieSectionInset()
  }
}

/// A text action inside running content: “Open in browser”, “Show all”.
public struct NessieLink: View {
  @Environment(\.nessiePalette) private var palette
  private let title: String
  private let icon: NessieIconName?
  private let destructive: Bool
  private let action: () -> Void

  public init(_ title: String, icon: NessieIconName? = nil, destructive: Bool = false, action: @escaping () -> Void) {
    self.title = title
    self.icon = icon
    self.destructive = destructive
    self.action = action
  }

  public var body: some View {
    Button(action: action) {
      HStack(spacing: NessieSpace.s4) {
        Text(title).multilineTextAlignment(.leading)
        if let icon { NessieIcon(icon, size: .sm) }
      }
      .nessieText(.labelStrong)
      .foregroundStyle(destructive ? palette.dangerText : palette.link)
      .frame(minHeight: NessieSize.touchTarget, alignment: .leading)
      .contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
    .nessieSectionInset()
  }
}

/// Two or three buttons that decide one thing. They sit side by side and stack when the column is narrow
/// or the text is large. Put the action that goes ahead first.
public struct NessieButtonRow<Content: View>: View {
  private let content: Content

  public init(@ViewBuilder content: () -> Content) { self.content = content() }

  public var body: some View {
    ViewThatFits(in: .horizontal) {
      HStack(spacing: NessieSpace.s8) { content }
      VStack(alignment: .leading, spacing: NessieSpace.s8) { content }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .nessieSectionInset()
  }
}
