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

public struct NessieCalendarBlock {
  let span: NessieCalendarSpan
  let label: String
  let tone: NessieTone
  let action: (() -> Void)?
  public init(_ span: NessieCalendarSpan, label: String, tone: NessieTone = .info, action: (() -> Void)? = nil) {
    self.span = span
    self.label = label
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
    self.ticks = ticks.filter { (0...1).contains($0.position) }
    self.lanes = lanes
    self.now = now
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      GeometryReader { geometry in
        let width = geometry.size.width / CGFloat(max(ticks.count, 1))
        ForEach(ticks.indices, id: \.self) { index in
          let tick = ticks[index]
          let center = min(max(geometry.size.width * tick.position, width / 2), geometry.size.width - width / 2)
          Text(tick.label).nessieText(.caption).lineLimit(1)
            .frame(width: width).position(x: center, y: NessieSpace.s12)
        }
      }.frame(height: NessieSpace.s24)
      ForEach(lanes.indices, id: \.self) { index in
        lane(lanes[index])
      }
    }
  }

  private func lane(_ lane: NessieCalendarLane) -> some View {
    let tracks = calendarTracks(lane.blocks)
    return VStack(alignment: .leading, spacing: NessieSpace.s4) {
      if !lane.label.isEmpty {
        if let action = lane.onLabel { NessieLink(lane.label, action: action) }
        else { Text(lane.label).nessieText(.captionStrong) }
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
    GeometryReader { geometry in
      ForEach(blocks.indices, id: \.self) { index in
        let block = blocks[index]
        let rect = strip(block.span, width: geometry.size.width, height: geometry.size.height)
        let ink = Rectangle().fill(block.tone.fill(palette)).frame(height: NessieSpace.s16)
          .frame(width: rect.width, height: rect.height).contentShape(Rectangle())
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
    }.frame(height: NessieSize.touchTarget)
  }

  private func strip(_ span: NessieCalendarSpan, width: CGFloat, height: CGFloat) -> CGRect {
    guard span.start.isFinite, span.end.isFinite else { return .zero }
    let left = min(max(span.start, 0), 1) * width
    let right = min(max(span.end, 0), 1) * width
    return CGRect(x: left, y: 0, width: max(right - left, 0), height: height)
  }
}
