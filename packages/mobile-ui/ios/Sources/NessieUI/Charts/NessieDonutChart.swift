import SwiftUI

/// One part of a whole. `text` is its value as a person reads it.
public struct NessieChartSlice {
  let label: String
  let value: Double
  let text: String
  let tone: NessieChartTone

  public init(_ label: String, value: Double, text: String, tone: NessieChartTone) {
    self.label = label
    self.value = value
    self.text = text
    self.tone = tone
  }
}

/// A ring of parts with the total at its centre and every part named with its value underneath.
public struct NessieDonutChart: View {
  private let label: String
  private let slices: [NessieChartSlice]
  private let total: String
  private let totalCaption: String
  @Environment(\.nessiePalette) private var palette

  public init(_ label: String, slices: [NessieChartSlice], total: String, totalCaption: String) {
    self.label = label
    self.slices = slices
    self.total = total
    self.totalCaption = totalCaption
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      ZStack {
        Canvas { context, size in draw(context, size) }
          .accessibilityHidden(true)
        VStack(spacing: NessieSpace.s0) {
          Text(total).nessieText(.title, .ink).lineLimit(1).minimumScaleFactor(0.5)
          Text(totalCaption).nessieText(.caption, .inkMuted)
        }
        .padding(.horizontal, NessieSpace.s32)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label + ", " + totalCaption + " " + total)
      }
      .frame(width: NessieSpace.s40 * 4, height: NessieSpace.s40 * 4)
      .environment(\.layoutDirection, .leftToRight)
      .frame(maxWidth: .infinity)
      NessieChartLegend(keys: slices.map { NessieChartKey(label: $0.label, tone: $0.tone, value: $0.text) })
    }
  }

  private func draw(_ context: GraphicsContext, _ size: CGSize) {
    let width = min(size.width, size.height) * 0.17
    let radius = (min(size.width, size.height) - width) / 2
    let centre = CGPoint(x: size.width / 2, y: size.height / 2)
    let gap = slices.count > 1 ? 1.5 : 0
    for (slice, sector) in zip(slices, chartSectors(slices.map(\.value))) where sector.sweep > 0 {
      var arc = Path()
      arc.addArc(
        center: centre, radius: radius, startAngle: .degrees(sector.start - 90),
        endAngle: .degrees(sector.start - 90 + max(sector.sweep - gap, 0.5)), clockwise: false)
      context.stroke(arc, with: .color(slice.tone.color(palette)), lineWidth: width)
    }
  }
}
