import SwiftUI

/// One button of a `NessieFormatBar`.
public struct NessieFormatItem {
  let icon: NessieIconName?
  let title: String
  let label: String
  let isActive: Bool
  let action: () -> Void

  /// `isActive` says the words chosen, or the caret, already have this format.
  public init(_ label: String, icon: NessieIconName, isActive: Bool = false, action: @escaping () -> Void) {
    self.icon = icon
    self.title = ""
    self.label = label
    self.isActive = isActive
    self.action = action
  }

  /// A format with no icon is written out: H2, H3.
  public init(_ label: String, title: String, isActive: Bool = false, action: @escaping () -> Void) {
    self.icon = nil
    self.title = title
    self.label = label
    self.isActive = isActive
    self.action = action
  }
}

/// A row of formatting buttons above the text they format. It scrolls sideways when it does not fit, and pressing
/// one leaves the caret where it is.
public struct NessieFormatBar: View {
  @Environment(\.nessiePalette) private var palette
  private let items: [NessieFormatItem]

  public init(_ items: [NessieFormatItem]) { self.items = items }

  public var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: NessieSpace.s0) {
        ForEach(Array(items.enumerated()), id: \.offset) { _, item in button(item) }
      }
    }
  }

  private func button(_ item: NessieFormatItem) -> some View {
    Button(action: item.action) {
      Group {
        if let icon = item.icon {
          NessieIcon(icon)
        } else {
          Text(item.title).nessieText(.bodyStrong)
        }
      }
      .foregroundStyle(item.isActive ? palette.link : palette.ink)
      .frame(width: NessieSize.controlCompact, height: NessieSize.controlCompact)
      .background(item.isActive ? palette.accentSoft : .clear, in: Circle())
      .frame(minWidth: NessieSize.touchTarget, minHeight: NessieSize.touchTarget)
      .contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
    .accessibilityLabel(item.label)
    .accessibilityAddTraits(item.isActive ? .isSelected : [])
  }
}
