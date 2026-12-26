import SwiftUI

public struct NessieCalendarSpan {
  public let start: CGFloat
  public let end: CGFloat
  /// Fractions of the same elapsed-time window for every lane.
  public init(_ start: CGFloat, _ end: CGFloat) {
    self.start = start
    self.end = end
  }
}

public struct NessieCalendarTick {
  let position: CGFloat
  let label: String
  public init(_ position: CGFloat, _ label: String) {
    self.position = position
    self.label = label
  }
}

/// `label` is what a screen reader says. A block with a title is a card that shows it, with its detail beneath,
/// once it is as wide as a finger; one without is a plain bar.
public struct NessieCalendarBlock {
  let span: NessieCalendarSpan
  let label: String
  let title: String?
  let detail: String
  let tone: NessieTone
  let action: (() -> Void)?
  public init(_ span: NessieCalendarSpan, label: String, title: String? = nil, detail: String = "",
              tone: NessieTone = .info, action: (() -> Void)? = nil) {
    self.span = span
    self.label = label
    self.title = title
    self.detail = detail
    self.tone = tone
    self.action = action
  }
}

public struct NessieCalendarLane {
  let label: String
  let detail: String
  let working: [NessieCalendarSpan]
  let blocks: [NessieCalendarBlock]
  let onLabel: (() -> Void)?
  public init(_ label: String, detail: String = "", working: [NessieCalendarSpan] = [],
              blocks: [NessieCalendarBlock] = [], onLabel: (() -> Void)? = nil) {
    self.label = label
    self.detail = detail
    self.working = working
    self.blocks = blocks
    self.onLabel = onLabel
  }
}

func calendarTracks(_ blocks: [NessieCalendarBlock]) -> [[NessieCalendarBlock]] {
  let visible = blocks.filter { block in
    let span = block.span
    return span.start.isFinite && span.end.isFinite && span.start < span.end && span.end > 0 && span.start < 1
  }
  var tracks: [[NessieCalendarBlock]] = []
  for block in visible.sorted(by: { $0.span.start < $1.span.start }) {
    if let index = tracks.firstIndex(where: { ($0.last?.span.end ?? 0) <= block.span.start }) {
      tracks[index].append(block)
    } else {
      tracks.append([block])
    }
  }
  return tracks
}

public struct NessieCalendarGrid: View {
  private let ticks: [NessieCalendarTick]
  private let lanes: [NessieCalendarLane]
  private let now: CGFloat?
  @Environment(\.nessiePalette) private var palette

  public init(ticks: [NessieCalendarTick], lanes: [NessieCalendarLane], now: CGFloat? = nil) {
    var positions = Set<CGFloat>()
    self.ticks = ticks.filter { (0...1).contains($0.position) && positions.insert($0.position).inserted }
      .sorted { $0.position < $1.position }
    self.lanes = lanes
    self.now = now
  }

  @ScaledMetric(relativeTo: .caption) private var headerHeight: CGFloat = NessieSpace.s24
  /// Two lines of a card, however large the text is.
  @ScaledMetric(relativeTo: .caption) private var cardHeight: CGFloat = NessieSize.touchTarget

  private func boundary(_ index: Int) -> CGFloat {
    guard ticks.indices.contains(index) else { return 1 }
    guard ticks.last?.position == 1 else { return ticks[index].position }
    return index == 0 ? 0 : (ticks[index - 1].position + ticks[index].position) / 2
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      GeometryReader { geometry in
        ForEach(ticks.indices, id: \.self) { index in
          let tick = ticks[index]
          let start = boundary(index)
          let end = boundary(index + 1)
          let centered = ticks.last?.position == 1 && index > 0
          let alignment: Alignment = tick.position == 1 ? .trailing : (centered ? .center : .leading)
          Text(tick.label).nessieText(.caption).lineLimit(1).minimumScaleFactor(0.8)
            .padding(.horizontal, NessieSpace.s2)
            .frame(width: geometry.size.width * (end - start), alignment: alignment)
            .position(x: geometry.size.width * (start + end) / 2, y: headerHeight / 2)
        }
      }.frame(height: headerHeight)
      ForEach(lanes.indices, id: \.self) { index in
        lane(lanes[index])
      }
    }
  }

  private func lane(_ lane: NessieCalendarLane) -> some View {
    let tracks = calendarTracks(lane.blocks)
    return VStack(alignment: .leading, spacing: NessieSpace.s4) {
      if !lane.label.isEmpty {
        if let action = lane.onLabel {
          NessieLink(lane.label, action: action)
        } else {
          Text(lane.label).nessieText(.captionStrong)
        }
      }
      if !lane.detail.isEmpty { Text(lane.detail).nessieText(.caption) }
      VStack(spacing: 0) {
        ForEach(0..<max(1, tracks.count), id: \.self) { index in
          track(index < tracks.count ? tracks[index] : [])
        }
      }.background {
        Canvas { context, size in
          context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(palette.surfacePressed))
          for interval in lane.working {
            let rect = strip(interval, width: size.width, height: size.height)
            if rect.width > 0 { context.fill(Path(rect), with: .color(palette.surface)) }
          }
          for tick in ticks {
            let x = tick.position * size.width
            var line = Path()
            line.move(to: CGPoint(x: x, y: 0))
            line.addLine(to: CGPoint(x: x, y: size.height))
            context.stroke(line, with: .color(palette.divider))
          }
          if let now, (0...1).contains(now) {
            let rect = CGRect(x: now * size.width, y: 0, width: NessieSpace.s2, height: size.height)
            context.fill(Path(rect), with: .color(palette.accent))
          }
        }.accessibilityHidden(true)
      }
    }
  }

  private func track(_ blocks: [NessieCalendarBlock]) -> some View {
    let hasCards = blocks.contains { $0.title != nil }
    return GeometryReader { geometry in
      ForEach(blocks.indices, id: \.self) { index in
        let block = blocks[index]
        let rect = strip(block.span, width: geometry.size.width, height: geometry.size.height)
        let ink = drawn(block, rect.size).frame(width: rect.width, height: rect.height).contentShape(Rectangle())
        Group {
          if let action = block.action {
            Button(action: action) { ink }.buttonStyle(.plain)
          } else {
            ink.accessibilityElement()
          }
        }
        .accessibilityLabel(block.label)
        .position(x: rect.midX, y: rect.midY)
      }
    }.frame(height: hasCards ? max(NessieSize.touchTarget, cardHeight) : NessieSize.touchTarget)
  }

  @ViewBuilder private func drawn(_ block: NessieCalendarBlock, _ size: CGSize) -> some View {
    if let title = block.title {
      HStack(spacing: NessieSpace.s0) {
        block.tone.fill(palette).frame(width: NessieSpace.s4)
        if size.width >= NessieSize.touchTarget {
          VStack(alignment: .leading, spacing: NessieSpace.s0) {
            Text(title).nessieText(.captionStrong)
            if !block.detail.isEmpty { Text(block.detail).nessieText(.caption) }
          }
          .lineLimit(1)
          .foregroundStyle(block.tone.text(palette))
          .padding(.horizontal, NessieSpace.s4)
        }
        Spacer(minLength: NessieSpace.s0)
      }
      .frame(width: max(size.width - NessieSpace.s2, 0), height: max(size.height - NessieSpace.s4, 0))
      .background(block.tone.soft(palette))
      .clipShape(RoundedRectangle.nessie(NessieRadius.xs))
      .frame(maxWidth: .infinity, alignment: .leading)
    } else {
      Rectangle().fill(block.tone.fill(palette)).frame(height: NessieSpace.s16)
    }
  }

  private func strip(_ span: NessieCalendarSpan, width: CGFloat, height: CGFloat) -> CGRect {
    guard span.start.isFinite, span.end.isFinite else { return .zero }
    let left = min(max(span.start, 0), 1) * width
    let right = min(max(span.end, 0), 1) * width
    return CGRect(x: left, y: 0, width: max(right - left, 0), height: height)
  }
}
