import NessieUI
import SwiftUI

public enum FamPageWidth: Sendable {
  /// One column that stays easy to read on a large screen.
  case content
  /// The whole width: a week, a page of two columns.
  case full
}

/// The body of a family screen: the page, its gaps, its scrolling. What stands on it keeps the
/// page's margin with `nessiePageMargin`, as the shared components do themselves.
public struct FamPage<Content: View>: View {
  @Environment(\.famPalette) private var palette
  private let width: FamPageWidth
  private let spacing: CGFloat
  private let isUnderStatusBar: Bool
  private let onRefresh: (@Sendable () async -> Void)?
  private let content: Content

  /// `isUnderStatusBar` for a page with no navigation bar: the clock keeps a ground of its own.
  public init(
    width: FamPageWidth = .content, spacing: CGFloat = FamSpace.section, isUnderStatusBar: Bool = false,
    onRefresh: (@Sendable () async -> Void)? = nil, @ViewBuilder content: () -> Content
  ) {
    self.width = width
    self.spacing = spacing
    self.isUnderStatusBar = isUnderStatusBar
    self.onRefresh = onRefresh
    self.content = content()
  }

  private var page: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: spacing) { content }
        .frame(maxWidth: width == .content ? FamSize.content + 80 : .infinity, alignment: .leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, FamSpace.inner)
        .padding(.bottom, 32)
    }
    .scrollDismissesKeyboard(.interactively)
  }

  public var body: some View {
    Group {
      if let onRefresh { page.refreshable { await onRefresh() } } else { page }
    }
    .background { palette.page.ignoresSafeArea() }
    .overlay(alignment: .top) {
      if isUnderStatusBar {
        Color.clear.frame(height: 0).background(palette.page.opacity(0.94), ignoresSafeAreaEdges: .top)
      }
    }
  }
}

/// What stands where something is being read, or could not be.
public struct FamWaiting: View {
  @Environment(\.famPalette) private var palette
  @Environment(\.nessieStrings) private var strings
  private let failure: String?
  private let rows: Int
  private let retry: (() -> Void)?

  /// Still reading.
  public init(rows: Int = 3) {
    failure = nil
    self.rows = rows
    retry = nil
  }

  public init(failed failure: String, retry: (() -> Void)? = nil) {
    self.failure = failure
    rows = 0
    self.retry = retry
  }

  public var body: some View {
    if let failure {
      HStack(spacing: FamSpace.inner) {
        FamQuiet(failure)
        if let retry { FamButton(strings.retry, tone: .quiet, isCompact: true, action: retry) }
      }
    } else {
      VStack(alignment: .leading, spacing: 18) {
        ForEach(0..<rows, id: \.self) { row in
          Capsule().fill(palette.surface).frame(height: 14).frame(maxWidth: row % 2 == 0 ? 260 : 190)
        }
      }
      .padding(.vertical, FamSpace.inner)
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement()
      .accessibilityLabel(strings.loading)
    }
  }
}
