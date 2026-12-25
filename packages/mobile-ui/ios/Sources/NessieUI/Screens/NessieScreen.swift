import SwiftUI

public enum NessieScreenWidth: Sendable {
  /// Text and forms keep a readable measure and sit centred on a wide screen.
  case readable
  /// Lists, tables and media use the whole width.
  case full

  var points: CGFloat? { self == .readable ? NessieSize.readableWidth : nil }
}

public enum NessieScreenSurface: Sendable {
  /// The page colour. Lists, conversations, reading.
  case plain
  /// The recessed colour that grouped sections and cards stand out from. Forms, settings, dashboards.
  case grouped
}

/// The body of every screen: its background, its scrolling, its width and pull to refresh.
/// Bars, a pinned footer and a toast are added with `nessieTopBar`, `nessieBottomBar` and `nessieToast`.
public struct NessieScreen<Content: View>: View {
  @Environment(\.nessiePalette) private var palette
  private let surface: NessieScreenSurface
  private let width: NessieScreenWidth
  private let scrolls: Bool
  private let spacing: CGFloat
  private let onRefresh: (@Sendable () async -> Void)?
  private let content: Content

  /// Pass `scrolls: false` for a screen whose content scrolls itself: a `NessieList`, a transcript.
  public init(
    surface: NessieScreenSurface = .plain, width: NessieScreenWidth = .readable, scrolls: Bool = true,
    spacing: CGFloat = NessieSpace.s16, onRefresh: (@Sendable () async -> Void)? = nil,
    @ViewBuilder content: () -> Content
  ) {
    self.surface = surface
    self.width = width
    self.scrolls = scrolls
    self.spacing = spacing
    self.onRefresh = onRefresh
    self.content = content()
  }

  private var background: Color { surface == .grouped ? palette.surfaceSunken : palette.surface }

  @ViewBuilder private var page: some View {
    if scrolls {
      ScrollView {
        VStack(alignment: .leading, spacing: spacing) { content }
          .frame(maxWidth: width.points, alignment: .leading)
          .frame(maxWidth: .infinity)
          .padding(.vertical, NessieSpace.s16)
      }
      .scrollDismissesKeyboard(.interactively)
    } else {
      // One view, so a bar or a toolbar put on the screen is not put on each of its parts.
      VStack(spacing: spacing) { content }
        .frame(maxWidth: width.points)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }
  }

  public var body: some View {
    Group {
      if let onRefresh { page.refreshable { await onRefresh() } } else { page }
    }
    .background(background.ignoresSafeArea())
    .environment(\.nessieScreenSurface, surface)
  }
}

private struct NessieScreenSurfaceKey: EnvironmentKey {
  static let defaultValue = NessieScreenSurface.plain
}

extension EnvironmentValues {
  /// The surface of the screen a view sits on, so a section knows what it has to stand out from.
  public var nessieScreenSurface: NessieScreenSurface {
    get { self[NessieScreenSurfaceKey.self] }
    set { self[NessieScreenSurfaceKey.self] = newValue }
  }
}

private struct NessieBottomBarModifier<Bar: View>: ViewModifier {
  @Environment(\.nessiePalette) private var palette
  let bar: Bar

  func body(content: Content) -> some View {
    content.safeAreaInset(edge: .bottom, spacing: NessieSpace.s0) {
      VStack(spacing: NessieSpace.s0) {
        NessieDivider()
        bar
          .frame(maxWidth: NessieSize.readableWidth)
          .frame(maxWidth: .infinity)
          .padding(.horizontal, NessieSpace.s16)
          .padding(.vertical, NessieSpace.s8)
      }
      .background(palette.surface.ignoresSafeArea(edges: .bottom))
    }
  }
}

extension View {
  /// Pins the actions that finish a screen above the bottom edge, clear of the keyboard and the home
  /// indicator: the step of a flow, the reply of a ticket. A screen that saves by itself has none.
  public func nessieBottomBar<Bar: View>(@ViewBuilder _ bar: () -> Bar) -> some View {
    modifier(NessieBottomBarModifier(bar: bar()))
  }

  /// Floats a `NessieFAB` over the end of a screen. The page shows through around it and can always be
  /// scrolled clear of it, so it never covers the last row for good.
  public func nessieFloating<Floating: View>(@ViewBuilder _ floating: () -> Floating) -> some View {
    safeAreaInset(edge: .bottom, alignment: .trailing, spacing: 0) {
      floating().padding(NessieSpace.s16)
    }
  }

  /// Insets a block of a screen to the page margin. Sections and cards do this themselves.
  public func nessiePageMargin() -> some View {
    padding(.horizontal, NessieSpace.s16)
  }
}

/// The heading of a page inside its scroll: what this screen is, in a line, and one sentence if it needs it.
public struct NessiePageHeader<Trailing: View>: View {
  private let title: String
  private let subtitle: String?
  private let eyebrow: String?
  private let trailing: Trailing

  public init(
    _ title: String, subtitle: String? = nil, eyebrow: String? = nil, @ViewBuilder trailing: () -> Trailing
  ) {
    self.title = title
    self.subtitle = subtitle
    self.eyebrow = eyebrow
    self.trailing = trailing()
  }

  public var body: some View {
    HStack(alignment: .top, spacing: NessieSpace.s12) {
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        if let eyebrow, !eyebrow.isEmpty { Text(eyebrow).nessieText(.captionStrong, .inkSubtle) }
        Text(title).nessieText(.display, .ink).accessibilityAddTraits(.isHeader)
        if let subtitle, !subtitle.isEmpty { Text(subtitle).nessieText(.label, .inkMuted) }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      trailing
    }
    .nessiePageMargin()
  }
}

extension NessiePageHeader where Trailing == EmptyView {
  public init(_ title: String, subtitle: String? = nil, eyebrow: String? = nil) {
    self.init(title, subtitle: subtitle, eyebrow: eyebrow) { EmptyView() }
  }
}
