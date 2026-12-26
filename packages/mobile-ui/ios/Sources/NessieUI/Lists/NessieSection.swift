import SwiftUI

/// The room a control asks for when it stands on its own in a section, among rows that have theirs.
private struct NessieSectionInsetKey: _ViewTraitKey {
  static let defaultValue: EdgeInsets? = nil
}

extension View {
  /// Lets a section give this control the margins of a row. Anywhere else it changes nothing.
  func nessieSectionInset(vertical: CGFloat = NessieSpace.s8) -> some View {
    _trait(
      NessieSectionInsetKey.self,
      EdgeInsets(top: vertical, leading: NessieSpace.s16, bottom: vertical, trailing: NessieSpace.s16))
  }
}

/// Puts a hairline between the views it is given, and none after the last.
struct NessieDividedLayout: _VariadicView_MultiViewRoot {
  let inset: CGFloat

  @ViewBuilder func body(children: _VariadicView.Children) -> some View {
    let last = children.last?.id
    ForEach(children) { child in
      if let inset = child[NessieSectionInsetKey.self] {
        child.padding(inset).frame(maxWidth: .infinity, alignment: .leading)
      } else {
        child
      }
      if child.id != last { NessieDivider(inset: inset) }
    }
  }
}

/// The heading of a group of rows. Menus say it in capitals; pages say it as written.
/// With `isExpanded` the heading folds its group.
public struct NessieSectionHeader<Trailing: View>: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieScope) private var scope
  private let title: String
  private let count: Int?
  private let isExpanded: Binding<Bool>?
  private let trailing: Trailing

  public init(
    _ title: String, count: Int? = nil, isExpanded: Binding<Bool>? = nil,
    @ViewBuilder trailing: () -> Trailing
  ) {
    self.title = title
    self.count = count
    self.isExpanded = isExpanded
    self.trailing = trailing()
  }

  private var heading: some View {
    HStack(spacing: NessieSpace.s6) {
      if let isExpanded {
        NessieIcon(.chevronRight, size: .sm, role: .inkSubtle)
          .rotationEffect(.degrees(isExpanded.wrappedValue ? 90 : 0))
      }
      Text(title)
        .nessieText(.captionStrong, .inkMuted)
        .textCase(scope == .navigation ? .uppercase : nil)
      if let count { Text(String(count)).nessieText(.caption, .inkSubtle).monospacedDigit() }
    }
    .frame(minHeight: NessieSize.controlCompact)
    .contentShape(Rectangle())
  }

  public var body: some View {
    HStack(spacing: NessieSpace.s8) {
      if let isExpanded {
        Button { isExpanded.wrappedValue.toggle() } label: { heading }
          .buttonStyle(.nessieFade)
          .nessieAnimation(NessieMotion.fast, value: isExpanded.wrappedValue)
      } else {
        heading.accessibilityAddTraits(.isHeader)
      }
      Spacer(minLength: NessieSpace.s8)
      trailing
    }
    .padding(.horizontal, NessieSpace.s16)
  }
}

extension NessieSectionHeader where Trailing == EmptyView {
  public init(_ title: String, count: Int? = nil, isExpanded: Binding<Bool>? = nil) {
    self.init(title, count: count, isExpanded: isExpanded) { EmptyView() }
  }
}

public enum NessieSectionStyle: String, CaseIterable, Sendable {
  /// Rows on a rounded card. For a page whose background is the sunken surface: settings, forms, details.
  case grouped
  /// Rows edge to edge. For a page that is one list.
  case plain
}

/// A group of rows inside a scrolling page, with hairlines between them. For a whole-screen list that
/// needs lazy loading or swipe actions use `NessieList`.
public struct NessieSection<Content: View>: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieScreenSurface) private var screenSurface
  private let title: String?
  private let footer: String?
  private let style: NessieSectionStyle
  private let content: Content

  public init(
    _ title: String? = nil, footer: String? = nil, style: NessieSectionStyle = .grouped,
    @ViewBuilder content: () -> Content
  ) {
    self.title = title
    self.footer = footer
    self.style = style
    self.content = content()
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      if let title { NessieSectionHeader(title) }
      VStack(spacing: NessieSpace.s0) {
        _VariadicView.Tree(NessieDividedLayout(inset: NessieSpace.s16)) { content }
      }
      .background(style == .grouped && screenSurface == .plain ? palette.surfaceRaised : palette.surface)
      .clipShape(RoundedRectangle.nessie(style == .grouped ? NessieRadius.lg : NessieSpace.s0))
      .padding(.horizontal, style == .grouped ? NessieSpace.s16 : NessieSpace.s0)
      if let footer {
        Text(footer).nessieText(.footnote, .inkSubtle)
          .padding(.horizontal, style == .grouped ? NessieSpace.s32 : NessieSpace.s16)
          .padding(.top, NessieSpace.s2)
      }
    }
  }
}

/// A whole-screen list: lazy, with pull to refresh and swipe actions. Put `NessieListSection`s in it.
public struct NessieList<Content: View>: View {
  @Environment(\.nessiePalette) private var palette
  private let style: NessieSectionStyle
  private let content: Content

  public init(style: NessieSectionStyle = .plain, @ViewBuilder content: () -> Content) {
    self.style = style
    self.content = content()
  }

  public var body: some View {
    Group {
      if style == .grouped {
        List { content }.listStyle(.insetGrouped)
      } else {
        List { content }.listStyle(.plain)
      }
    }
    .scrollContentBackground(.hidden)
    .background(style == .grouped ? palette.surfaceSunken : palette.surface)
    .environment(\.defaultMinListRowHeight, NessieSize.rowMinHeight)
  }
}

/// One section of a `NessieList`. It gives its rows the palette's surface and hairlines.
public struct NessieListSection<Content: View>: View {
  @Environment(\.nessiePalette) private var palette
  private let title: String?
  private let footer: String?
  private let content: Content

  public init(_ title: String? = nil, footer: String? = nil, @ViewBuilder content: () -> Content) {
    self.title = title
    self.footer = footer
    self.content = content()
  }

  public var body: some View {
    Section {
      content
        .listRowInsets(EdgeInsets())
        .listRowBackground(palette.surface)
        .listRowSeparatorTint(palette.divider)
        .alignmentGuide(.listRowSeparatorLeading) { _ in NessieSpace.s16 }
    } header: {
      if let title {
        Text(title).nessieText(.captionStrong, .inkMuted).textCase(nil)
      }
    } footer: {
      if let footer { Text(footer).nessieText(.footnote, .inkSubtle) }
    }
  }
}
