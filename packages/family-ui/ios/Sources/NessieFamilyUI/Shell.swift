import NessieUI
import SwiftUI

/// One section in the tab bar or the sidebar.
public struct FamTabItem<ID: Hashable>: Identifiable {
  public let id: ID
  public let title: String
  public let icon: NessieIconName
  /// What waits there.
  public let count: Int
  /// The name with what waits, for VoiceOver.
  public let spoken: String?
  public let identifier: String

  public init(
    _ id: ID, _ title: String, icon: NessieIconName, count: Int = 0, spoken: String? = nil, identifier: String = ""
  ) {
    self.id = id
    self.title = title
    self.icon = icon
    self.count = count
    self.spoken = spoken
    self.identifier = identifier
  }
}

/// The sections along the foot of a phone. What scrolls passes behind it.
public struct FamTabBar<ID: Hashable>: View {
  @Environment(\.famPalette) private var palette
  private let items: [FamTabItem<ID>]
  private let chosen: ID
  private let floor: CGFloat
  private let choose: (ID) -> Void

  /// `floor` is the safe area under the bar, which its surface covers.
  public init(_ items: [FamTabItem<ID>], chosen: ID, floor: CGFloat = 0, choose: @escaping (ID) -> Void) {
    self.items = items
    self.chosen = chosen
    self.floor = floor
    self.choose = choose
  }

  private func tab(_ item: FamTabItem<ID>) -> some View {
    let isChosen = item.id == chosen
    return Button { choose(item.id) } label: {
      VStack(spacing: 3) {
        NessieIcon(item.icon, size: .lg)
          .overlay(alignment: .topTrailing) {
            if item.count > 0 { FamBadge(item.count, isSmall: true).fixedSize().offset(x: 9, y: -5) }
          }
        Text(item.title).famText(.tab).lineLimit(1).minimumScaleFactor(0.8)
      }
      .foregroundStyle(isChosen ? palette.link : palette.inkMuted)
      .frame(maxWidth: .infinity)
      .padding(.top, FamSpace.small)
      .padding(.bottom, FamSpace.tight)
      .contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(item.spoken ?? item.title)
    .accessibilityAddTraits(isChosen ? [.isButton, .isSelected] : .isButton)
    .accessibilityIdentifier(item.identifier)
    // The bar keeps its height at the largest text; holding a tab shows it large.
    .accessibilityShowsLargeContentViewer {
      Label { Text(item.title) } icon: { NessieIcon(item.icon, size: .xl) }
    }
  }

  public var body: some View {
    HStack(spacing: 0) { ForEach(items) { tab($0) } }
      .dynamicTypeSize(...DynamicTypeSize.xxLarge)
      .padding(.horizontal, FamSpace.tight)
      .padding(.bottom, floor)
      .background { palette.bar.background(.ultraThinMaterial) }
      .overlay(alignment: .top) { Rectangle().fill(palette.line).frame(height: 1) }
      .environment(\.colorScheme, palette.isDark ? .dark : .light)
      .accessibilityElement(children: .contain)
      .accessibilityAddTraits(.isTabBar)
  }
}

/// The sections down the side of a larger screen, with the person at its foot. With little room
/// it keeps the icons alone.
public struct FamSidebar<ID: Hashable, Foot: View>: View {
  @Environment(\.famPalette) private var palette
  @Environment(\.famView) private var view
  private let name: String
  private let mark: Image?
  private let items: [FamTabItem<ID>]
  private let chosen: ID
  private let isNarrow: Bool
  private let choose: (ID) -> Void
  private let foot: Foot

  public init(
    _ name: String, mark: Image?, items: [FamTabItem<ID>], chosen: ID, isNarrow: Bool,
    choose: @escaping (ID) -> Void, @ViewBuilder foot: () -> Foot
  ) {
    self.name = name
    self.mark = mark
    self.items = items
    self.chosen = chosen
    self.isNarrow = isNarrow
    self.choose = choose
    self.foot = foot()
  }

  private func row(_ item: FamTabItem<ID>) -> some View {
    let isChosen = item.id == chosen
    let shape = RoundedRectangle(cornerRadius: FamRadius.button, style: .continuous)
    return Button { choose(item.id) } label: {
      HStack(spacing: FamSpace.inner) {
        NessieIcon(item.icon, size: .md).foregroundStyle(isChosen ? palette.link : palette.inkMuted)
          .overlay(alignment: .topTrailing) {
            if isNarrow, item.count > 0 { FamBadge(item.count, isSmall: true).fixedSize().offset(x: 10, y: -8) }
          }
        if !isNarrow {
          Text(item.title).famText(.item, \.ink).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
          if item.count > 0 { FamBadge(item.count, isSmall: true).fixedSize() }
        }
      }
      .padding(.horizontal, FamSpace.inner)
      .frame(maxWidth: .infinity, minHeight: max(42, view.press))
      .background(isChosen ? palette.page : .clear, in: shape)
      .overlay { if isChosen { shape.strokeBorder(palette.line, lineWidth: 1) } }
      .contentShape(shape)
    }
    .buttonStyle(.nessieFade)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(item.spoken ?? item.title)
    .accessibilityAddTraits(isChosen ? [.isButton, .isSelected] : .isButton)
    .accessibilityIdentifier(item.identifier)
  }

  public var body: some View {
    VStack(alignment: isNarrow ? .center : .leading, spacing: FamSpace.hair) {
      HStack(spacing: 10) {
        mark?.resizable().scaledToFit().frame(width: 28, height: 28).accessibilityHidden(true)
        if !isNarrow { Text(name).famText(.section, \.ink).lineLimit(1).truncationMode(.tail) }
      }
      .padding(.horizontal, isNarrow ? 0 : 10)
      .padding(.top, 22)
      .padding(.bottom, 18)
      ScrollView(showsIndicators: false) {
        VStack(spacing: FamSpace.hair) { ForEach(items) { row($0) } }
      }
      foot.padding(.top, FamSpace.inner).padding(.bottom, 14)
    }
    .padding(.horizontal, isNarrow ? 10 : 14)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .background { palette.surface.ignoresSafeArea() }
    .accessibilityElement(children: .contain)
  }
}
