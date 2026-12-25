import SwiftUI

/// A framed surface for one self-contained thing: a card in a conversation, a result, a summary.
/// It fills a phone's column and stops at a readable width on a tablet. A card never holds another card.
public struct NessieCard<Content: View>: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieLook) private var look
  @Environment(\.nessieCardFills) private var fills
  private let content: Content

  public init(@ViewBuilder content: () -> Content) { self.content = content() }

  public var body: some View {
    let shape = RoundedRectangle.nessie(look.cardRadius)
    VStack(alignment: .leading, spacing: NessieSpace.s8) { content }
      .padding(look.isOpen ? NessieSpace.s16 : NessieSpace.s12)
      .frame(maxWidth: fills ? .infinity : NessieSize.readableWidth, alignment: .leading)
      .background(look.isOpen ? Color.clear : palette.surfaceRaised, in: shape)
      .background(palette.surface, in: shape)
      .overlay { shape.strokeBorder(palette.border, lineWidth: NessieSize.borderWidth) }
      .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// A card's title with an optional line above it and a status beside it. A narrow column or large text
/// stacks the status under the title.
public struct NessieCardHeader: View {
  private let eyebrow: String?
  private let title: String
  private let status: String?
  private let tone: NessieTone

  public init(_ title: String, eyebrow: String? = nil, status: String? = nil, tone: NessieTone = .neutral) {
    self.title = title
    self.eyebrow = eyebrow
    self.status = status
    self.tone = tone
  }

  private var titleText: some View {
    Text(title).nessieText(.labelStrong, .ink)
      .multilineTextAlignment(.leading)
      .fixedSize(horizontal: false, vertical: true)
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s2) {
      if let eyebrow, !eyebrow.isEmpty { Text(eyebrow).nessieText(.captionStrong, .inkMuted) }
      ViewThatFits(in: .horizontal) {
        HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s8) {
          titleText
          Spacer(minLength: NessieSpace.s8)
          if let status { NessiePill(status, tone: tone) }
        }
        VStack(alignment: .leading, spacing: NessieSpace.s4) {
          titleText
          if let status { NessiePill(status, tone: tone) }
        }
      }
    }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }
}

/// A quoted region inside a card or a page: a preview, an excerpt, what will be sent. Not a second card.
public struct NessieInset<Content: View>: View {
  @Environment(\.nessiePalette) private var palette
  private let content: Content

  public init(@ViewBuilder content: () -> Content) { self.content = content() }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s6) { content }
      .padding(NessieSpace.s8)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(palette.surface, in: RoundedRectangle.nessie(NessieRadius.md))
      .overlay {
        RoundedRectangle.nessie(NessieRadius.md).strokeBorder(palette.border, lineWidth: NessieSize.borderWidth)
      }
  }
}

/// A message about the screen it sits on: something to know, something wrong, something that worked.
/// It stays until its cause is gone or the person dismisses it. For a passing confirmation use a toast.
public struct NessieNotice<Actions: View>: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieLook) private var look
  @Environment(\.nessieStrings) private var strings
  private let message: String
  private let title: String?
  private let tone: NessieTone
  private let onDismiss: (() -> Void)?
  private let actions: Actions

  public init(
    _ message: String, title: String? = nil, tone: NessieTone = .info, onDismiss: (() -> Void)? = nil,
    @ViewBuilder actions: () -> Actions
  ) {
    self.message = message
    self.title = title
    self.tone = tone
    self.onDismiss = onDismiss
    self.actions = actions()
  }

  public var body: some View {
    HStack(alignment: .top, spacing: NessieSpace.s8) {
      NessieIcon(tone.icon).foregroundStyle(tone.fill(palette))
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        if let title, !title.isEmpty { Text(title).nessieText(.labelStrong, .ink) }
        Text(message).nessieText(.label, .ink).fixedSize(horizontal: false, vertical: true)
        actions
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      if let onDismiss {
        Button(action: onDismiss) { NessieIcon(.close, size: .sm, role: .inkMuted) }
          .buttonStyle(.nessieFade)
          .accessibilityLabel(strings.close)
      }
    }
    .padding(NessieSpace.s12)
    .background(tone.soft(palette), in: RoundedRectangle.nessie(look.cardRadius))
  }
}

extension NessieNotice where Actions == EmptyView {
  public init(_ message: String, title: String? = nil, tone: NessieTone = .info, onDismiss: (() -> Void)? = nil) {
    self.init(message, title: title, tone: tone, onDismiss: onDismiss) { EmptyView() }
  }
}

/// A heading that folds what is under it. For options most people never change.
public struct NessieDisclosure<Content: View>: View {
  @Binding private var isExpanded: Bool
  private let title: String
  private let detail: String?
  private let content: Content

  public init(
    _ title: String, detail: String? = nil, isExpanded: Binding<Bool>, @ViewBuilder content: () -> Content
  ) {
    self.title = title
    self.detail = detail
    self._isExpanded = isExpanded
    self.content = content()
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s0) {
      Button { isExpanded.toggle() } label: {
        NessieRowLayout {
          EmptyView()
        } content: {
          VStack(alignment: .leading, spacing: NessieSpace.s2) {
            Text(title).nessieText(.body, .ink)
            if let detail, !detail.isEmpty { Text(detail).nessieText(.footnote, .inkMuted) }
          }
        } trailing: {
          NessieIcon(.chevronRight, size: .sm, role: .inkSubtle).rotationEffect(.degrees(isExpanded ? 90 : 0))
        }
      }
      .buttonStyle(.nessiePressable)
      if isExpanded { content }
    }
    .nessieAnimation(NessieMotion.fast, value: isExpanded)
  }
}

/// One number a person watches, with what it counts and an optional line about how it is doing.
public struct NessieStatTile: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieStatFillsRow) private var fillsRow
  private let label: String
  private let value: String
  private let caption: String?
  private let tone: NessieTone

  /// `value` is already formatted by the host. `tone` colours the caption: up, down, at risk.
  public init(_ label: String, value: String, caption: String? = nil, tone: NessieTone = .neutral) {
    self.label = label
    self.value = value
    self.caption = caption
    self.tone = tone
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      Text(label).nessieText(.caption, .inkMuted)
      Text(value).nessieText(.title, .ink).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
      if let caption, !caption.isEmpty {
        Text(caption).nessieText(.caption).foregroundStyle(tone == .neutral ? palette.inkSubtle : tone.text(palette))
      }
    }
    .padding(NessieSpace.s12)
    .frame(maxWidth: .infinity, maxHeight: fillsRow ? .infinity : nil, alignment: .topLeading)
    .background(palette.surfaceRaised, in: RoundedRectangle.nessie(NessieRadius.lg))
    .accessibilityElement(children: .combine)
  }
}

/// Stat tiles two to a row. The two tiles of a row are the same height, whatever each one holds.
public struct NessieStatGrid<Content: View>: View {
  private let content: Content

  public init(@ViewBuilder content: () -> Content) { self.content = content() }

  public var body: some View {
    NessieStatGridLayout(spacing: NessieSpace.s8) { content }
      .environment(\.nessieStatFillsRow, true)
  }
}

private struct NessieCardFillsKey: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  /// Set by `NessieArrangeGrid`, where a tile's width is the person's choice.
  var nessieCardFills: Bool {
    get { self[NessieCardFillsKey.self] }
    set { self[NessieCardFillsKey.self] = newValue }
  }
}

private struct NessieStatFillsRowKey: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  /// Set by `NessieStatGrid`, so a tile fills the height of its row.
  fileprivate var nessieStatFillsRow: Bool {
    get { self[NessieStatFillsRowKey.self] }
    set { self[NessieStatFillsRowKey.self] = newValue }
  }
}

/// Two equal columns. Each row is as tall as its taller tile, and both tiles are given that height.
private struct NessieStatGridLayout: Layout {
  let spacing: CGFloat

  private func gridWidth(for proposal: ProposedViewSize, _ subviews: Subviews) -> CGFloat {
    if let proposed = proposal.width, proposed.isFinite { return proposed }
    let widest = subviews.map { $0.sizeThatFits(.unspecified).width }.max() ?? 0
    return widest * 2 + spacing
  }

  private func tileWidth(in gridWidth: CGFloat) -> CGFloat { max((gridWidth - spacing) / 2, 0) }

  private func rowHeights(_ subviews: Subviews, width: CGFloat) -> [CGFloat] {
    let tile = ProposedViewSize(width: tileWidth(in: width), height: nil)
    return stride(from: 0, to: subviews.count, by: 2).map { start in
      let end = min(start + 2, subviews.count)
      return subviews[start..<end].map { $0.sizeThatFits(tile).height }.max() ?? 0
    }
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let total = gridWidth(for: proposal, subviews)
    let heights = rowHeights(subviews, width: total)
    let gaps = spacing * CGFloat(max(heights.count - 1, 0))
    return CGSize(width: total, height: heights.reduce(0, +) + gaps)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let tile = tileWidth(in: bounds.width)
    var y = bounds.minY
    for (row, height) in rowHeights(subviews, width: bounds.width).enumerated() {
      for offset in 0..<2 where row * 2 + offset < subviews.count {
        let x = bounds.minX + CGFloat(offset) * (tile + spacing)
        subviews[row * 2 + offset].place(
          at: CGPoint(x: x, y: y), anchor: .topLeading, proposal: ProposedViewSize(width: tile, height: height))
      }
      y += height + spacing
    }
  }
}
