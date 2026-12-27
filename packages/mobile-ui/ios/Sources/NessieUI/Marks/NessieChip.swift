import SwiftUI

/// A compact choice or token. With `action` it is a filter that can be on or off; with `onRemove` it is a
/// token in a field (a recipient, a label) that can be taken out.
public struct NessieChip: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieLook) private var look
  @Environment(\.nessieStrings) private var strings
  private let title: String
  private let icon: NessieIconName?
  private let isSelected: Bool
  private let count: Int?
  private let action: (() -> Void)?
  private let onRemove: (() -> Void)?

  /// A filter chip.
  public init(
    _ title: String, icon: NessieIconName? = nil, isSelected: Bool = false, count: Int? = nil,
    action: @escaping () -> Void
  ) {
    self.title = title
    self.icon = icon
    self.isSelected = isSelected
    self.count = count
    self.action = action
    self.onRemove = nil
  }

  /// A token. Without `onRemove` it only shows.
  public init(_ title: String, icon: NessieIconName? = nil, onRemove: (() -> Void)? = nil) {
    self.title = title
    self.icon = icon
    self.isSelected = false
    self.count = nil
    self.action = nil
    self.onRemove = onRemove
  }

  private var ink: Color {
    if look.isOpen { return isSelected ? palette.surface : palette.ink }
    return isSelected ? palette.link : palette.inkMuted
  }

  private var fill: Color {
    if look.isOpen { return isSelected ? palette.ink : .clear }
    return isSelected ? palette.accentSoft : palette.surfaceRaised
  }

  private var label: some View {
    HStack(spacing: NessieSpace.s4) {
      if let icon { NessieIcon(icon, size: .sm) }
      Text(title).lineLimit(1)
      if let count { Text(String(count)).monospacedDigit().foregroundStyle(palette.inkSubtle) }
      if let onRemove {
        Button(action: onRemove) { NessieIcon(.close, size: .sm) }
          .buttonStyle(.nessieFade)
          .accessibilityLabel(strings.remove)
      }
    }
    .nessieText(isSelected ? .labelStrong : .label)
    .foregroundStyle(ink)
    .padding(.horizontal, NessieSpace.s12)
    .frame(minHeight: NessieSize.controlCompact)
    .background(fill, in: Capsule())
    .overlay {
      if look.isOpen && !isSelected { Capsule().strokeBorder(palette.border, lineWidth: NessieSize.borderWidth) }
    }
    .contentShape(Capsule())
  }

  public var body: some View {
    if let action {
      Button(action: action) { label }
        .buttonStyle(.nessieFade)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    } else {
      label
    }
  }
}

/// A row of chips that scrolls sideways when it does not fit: filters above a list, tokens in a field.
public struct NessieChipStrip<Content: View>: View {
  @Environment(\.nessieLook) private var look
  private let hasMargin: Bool
  private let content: Content

  /// The strip runs to the edges of the page and starts at its margin. Without a margin it fits a field, which is
  /// set in already.
  public init(hasMargin: Bool = true, @ViewBuilder content: () -> Content) {
    self.hasMargin = hasMargin
    self.content = content()
  }

  public var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: NessieSpace.s8) { content }.padding(.horizontal, hasMargin ? look.margin : NessieSpace.s0)
    }
  }
}
