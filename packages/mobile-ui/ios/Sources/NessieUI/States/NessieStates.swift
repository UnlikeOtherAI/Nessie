import SwiftUI

/// What a list or a page shows when it has nothing yet: what would be here, and the way to add the first one.
public struct NessieEmptyState<Actions: View>: View {
  private let title: String
  private let message: String?
  private let icon: NessieIconName?
  private let actions: Actions

  public init(
    _ title: String, message: String? = nil, icon: NessieIconName? = nil,
    @ViewBuilder actions: () -> Actions
  ) {
    self.title = title
    self.message = message
    self.icon = icon
    self.actions = actions()
  }

  public var body: some View {
    VStack(spacing: NessieSpace.s8) {
      if let icon { NessieIcon(icon, size: .hero, role: .inkSubtle) }
      Text(title).nessieText(.heading, .ink)
      if let message, !message.isEmpty { Text(message).nessieText(.label, .inkMuted) }
      actions.padding(.top, NessieSpace.s8)
    }
    .multilineTextAlignment(.center)
    .padding(NessieSpace.s24)
    .frame(maxWidth: .infinity)
  }
}

extension NessieEmptyState where Actions == EmptyView {
  public init(_ title: String, message: String? = nil, icon: NessieIconName? = nil) {
    self.init(title, message: message, icon: icon) { EmptyView() }
  }
}

public enum NessieStateLayout: String, CaseIterable, Sendable {
  /// Fills the page or the list it stands in for.
  case page
  /// One row among others: a failed section, a failed load of more rows.
  case inline
}

/// A read that failed, in a sentence, with the way to try again. The sentence is the server's or a
/// translated one; it never shows a code.
public struct NessieErrorState: View {
  @Environment(\.nessieStrings) private var strings
  private let message: String
  private let title: String?
  private let layout: NessieStateLayout
  private let retry: (() -> Void)?

  public init(
    _ message: String, title: String? = nil, layout: NessieStateLayout = .page, retry: (() -> Void)? = nil
  ) {
    self.message = message
    self.title = title
    self.layout = layout
    self.retry = retry
  }

  public var body: some View {
    switch layout {
    case .page:
      VStack(spacing: NessieSpace.s8) {
        NessieIcon(.error, size: .hero, role: .danger)
        if let title, !title.isEmpty { Text(title).nessieText(.heading, .ink) }
        Text(message).nessieText(.label, .inkMuted)
        if let retry {
          NessieButton(strings.retry, icon: .refresh, action: retry).padding(.top, NessieSpace.s8)
        }
      }
      .multilineTextAlignment(.center)
      .padding(NessieSpace.s24)
      .frame(maxWidth: .infinity)
    case .inline:
      HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s8) {
        NessieIcon(.error, size: .sm, role: .danger)
        Text(message).nessieText(.label, .dangerText).frame(maxWidth: .infinity, alignment: .leading)
        if let retry { NessieLink(strings.retry, action: retry) }
      }
      .padding(.horizontal, NessieSpace.s16)
      .frame(minHeight: NessieSize.rowMinHeight)
    }
  }
}

/// Work of unknown length. With no label it says “Loading” to assistive technology.
public struct NessieSpinner: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieStrings) private var strings
  private let label: String?

  /// A given label is shown beside the spinner.
  public init(_ label: String? = nil) { self.label = label }

  public var body: some View {
    HStack(spacing: NessieSpace.s8) {
      ProgressView().tint(palette.inkSubtle)
      if let label { Text(label).nessieText(.label, .inkMuted) }
    }
    .frame(maxWidth: .infinity, minHeight: NessieSize.rowMinHeight)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(label ?? strings.loading)
  }
}

public enum NessieSkeletonVariant: String, CaseIterable, Sendable {
  /// Rows with a leading mark and two lines.
  case list
  /// A heading and a few lines of facts.
  case detail
  /// Blocks the size of cards.
  case cards
}

/// The shape of what is loading, so a screen arrives once and nothing moves when the read lands.
public struct NessieSkeleton: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieStrings) private var strings
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var dimmed = false
  private let variant: NessieSkeletonVariant
  private let count: Int

  public init(_ variant: NessieSkeletonVariant = .list, count: Int = 6) {
    self.variant = variant
    self.count = count
  }

  private func bar(width: CGFloat? = nil, height: CGFloat = NessieSpace.s12) -> some View {
    RoundedRectangle.nessie(NessieRadius.xs).fill(palette.surfacePressed)
      .frame(width: width, height: height)
      .frame(maxWidth: width == nil ? .infinity : nil, alignment: .leading)
  }

  @ViewBuilder private func block(_ index: Int) -> some View {
    switch variant {
    case .list:
      HStack(spacing: NessieSpace.s12) {
        Circle().fill(palette.surfacePressed).frame(width: NessieSize.avatarMd, height: NessieSize.avatarMd)
        VStack(alignment: .leading, spacing: NessieSpace.s8) {
          bar(width: index.isMultiple(of: 2) ? 160 : 120)
          bar(height: NessieSpace.s8)
        }
      }
      .frame(height: NessieSize.skeletonRow)
    case .detail:
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        bar(width: index == 0 ? 200 : 96, height: index == 0 ? NessieSpace.s20 : NessieSpace.s8)
        bar()
      }
      .padding(.vertical, NessieSpace.s8)
    case .cards:
      RoundedRectangle.nessie(NessieRadius.lg).fill(palette.surfacePressed)
        .frame(height: NessieSize.avatarXxl)
        .padding(.vertical, NessieSpace.s4)
    }
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s0) {
      ForEach(0..<count, id: \.self) { index in block(index) }
    }
    .padding(.horizontal, NessieSpace.s16)
    .opacity(dimmed ? NessieOpacity.skeleton : 1)
    .onAppear {
      guard !reduceMotion else { return }
      withAnimation(.easeInOut(duration: NessieMotion.slow * 3).repeatForever(autoreverses: true)) { dimmed = true }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(strings.loading)
  }
}

/// Where a read stands.
public enum NessieLoadPhase<Value> {
  case loading
  /// The sentence to show.
  case failed(String)
  case loaded(Value)
}

/// Shows a read as it stands: the skeleton, the failure with its retry, or the content. Content decides
/// what “nothing here” looks like, so a read that is still on its way is never shown as empty.
public struct NessieLoadState<Value, Content: View>: View {
  private let phase: NessieLoadPhase<Value>
  private let skeleton: NessieSkeletonVariant
  private let retry: (() -> Void)?
  private let content: (Value) -> Content

  public init(
    _ phase: NessieLoadPhase<Value>, skeleton: NessieSkeletonVariant = .list, retry: (() -> Void)? = nil,
    @ViewBuilder content: @escaping (Value) -> Content
  ) {
    self.phase = phase
    self.skeleton = skeleton
    self.retry = retry
    self.content = content
  }

  public var body: some View {
    switch phase {
    case .loading: NessieSkeleton(skeleton)
    case .failed(let message): NessieErrorState(message, retry: retry)
    case .loaded(let value): content(value)
    }
  }
}

/// Where a list that loads in pages stands.
public enum NessiePagingState: Equatable, Sendable {
  /// There is more to load.
  case more
  case loading
  /// The sentence to show.
  case failed(String)
  /// Everything is loaded; the footer disappears.
  case finished
}

/// The last row of a list that loads in pages. A person asks for the next page; nothing loads by scrolling.
public struct NessieLoadMore: View {
  @Environment(\.nessieStrings) private var strings
  private let state: NessiePagingState
  private let title: String?
  private let action: () -> Void

  /// `title` replaces “Load more” where the list has its own word: “Earlier messages”.
  public init(_ state: NessiePagingState, title: String? = nil, action: @escaping () -> Void) {
    self.state = state
    self.title = title
    self.action = action
  }

  public var body: some View {
    switch state {
    case .finished: EmptyView()
    case .more: NessieButton(title ?? strings.loadMore, variant: .plain, fullWidth: true, action: action)
    case .loading: NessieSpinner()
    case .failed(let message): NessieErrorState(message, layout: .inline, retry: action)
    }
  }
}

/// Previous and Next for a list read one page at a time, with “Page 2 of 7” when the count is known.
/// It is not shown when everything fits on one page.
public struct NessiePager: View {
  @Environment(\.nessieStrings) private var strings
  private let page: Int
  private let pageCount: Int?
  private let hasNext: Bool
  private let onPrevious: () -> Void
  private let onNext: () -> Void

  /// `page` starts at 1. Leave `pageCount` nil for a list that only knows whether there is a next page.
  public init(
    page: Int, pageCount: Int? = nil, hasNext: Bool, onPrevious: @escaping () -> Void,
    onNext: @escaping () -> Void
  ) {
    self.page = page
    self.pageCount = pageCount
    self.hasNext = hasNext
    self.onPrevious = onPrevious
    self.onNext = onNext
  }

  public var body: some View {
    if page > 1 || hasNext {
      HStack(spacing: NessieSpace.s8) {
        NessieIconButton(.chevronLeft, label: strings.previous, action: onPrevious).disabled(page <= 1)
        Spacer(minLength: NessieSpace.s0)
        if let pageCount {
          Text(strings.page(page, of: pageCount)).nessieText(.label, .inkMuted).monospacedDigit()
        }
        Spacer(minLength: NessieSpace.s0)
        NessieIconButton(.chevronRight, label: strings.next, action: onNext).disabled(!hasNext)
      }
      .padding(.horizontal, NessieSpace.s4)
    }
  }
}

public enum NessieSaveState: Equatable, Sendable {
  case idle, saving, saved, failed
}

/// The one line that says a form saved itself. Forms save as they change; this replaces a Save button.
public struct NessieSaveStatus: View {
  @Environment(\.nessieStrings) private var strings
  private let state: NessieSaveState
  private let retry: (() -> Void)?

  public init(_ state: NessieSaveState, retry: (() -> Void)? = nil) {
    self.state = state
    self.retry = retry
  }

  public var body: some View {
    HStack(spacing: NessieSpace.s6) {
      switch state {
      case .idle: EmptyView()
      case .saving:
        ProgressView().controlSize(.mini)
        Text(strings.saving).nessieText(.caption, .inkMuted)
      case .saved:
        NessieIcon(.check, size: .sm, role: .success)
        Text(strings.saved).nessieText(.caption, .inkMuted)
      case .failed:
        NessieIcon(.error, size: .sm, role: .danger)
        Text(strings.saveFailed).nessieText(.caption, .dangerText)
        if let retry { NessieLink(strings.retry, action: retry) }
      }
    }
    .frame(minHeight: NessieSize.iconLg)
    .accessibilityElement(children: .combine)
  }
}

/// A passing confirmation, with at most one action to take it back.
public struct NessieToast: Identifiable {
  public let id = UUID()
  public var message: String
  public var actionTitle: String?
  public var action: (() -> Void)?
  /// Seconds before it leaves by itself.
  public var duration: Double

  public init(_ message: String, actionTitle: String? = nil, duration: Double = 5, action: (() -> Void)? = nil) {
    self.message = message
    self.actionTitle = actionTitle
    self.duration = duration
    self.action = action
  }
}

private struct NessieToastModifier: ViewModifier {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieLook) private var look
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @Binding var toast: NessieToast?

  func body(content: Content) -> some View {
    content.overlay(alignment: .bottom) {
      if let toast {
        HStack(spacing: NessieSpace.s12) {
          Text(toast.message).nessieText(.label).frame(maxWidth: .infinity, alignment: .leading)
          if let title = toast.actionTitle {
            Button(title) {
              toast.action?()
              self.toast = nil
            }
            .nessieText(.labelStrong)
          }
        }
        .foregroundStyle(palette.surface)
        .tint(palette.surface)
        .padding(.horizontal, NessieSpace.s16)
        .frame(minHeight: NessieSize.controlRegular)
        .background(palette.ink, in: RoundedRectangle.nessie(look.cardRadius))
        .nessieElevation(.floating)
        .padding(NessieSpace.s16)
        .transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))
        .task(id: toast.id) {
          try? await Task.sleep(nanoseconds: UInt64(toast.duration * 1_000_000_000))
          if !Task.isCancelled { self.toast = nil }
        }
        .accessibilityAddTraits(.isStaticText)
      }
    }
    .animation(reduceMotion ? nil : .nessie(), value: toast?.id)
  }
}

extension View {
  /// Shows a toast above the bottom edge of this view while the binding holds one.
  public func nessieToast(_ toast: Binding<NessieToast?>) -> some View {
    modifier(NessieToastModifier(toast: toast))
  }
}
