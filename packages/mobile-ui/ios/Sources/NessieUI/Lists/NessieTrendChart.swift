import SwiftUI

public struct NessieTrendPoint {
  let label: String
  let values: [Double?]
  public init(_ label: String, values: [Double?]) {
    self.label = label
    self.values = values
  }
}

public struct NessieTrendSeries {
  let label: String
  let tone: NessieTone
  public init(_ label: String, tone: NessieTone) {
    self.label = label
    self.tone = tone
  }
}

/// Position measured from the top of a zero-inclusive numeric axis.
func trendScale(_ values: [Double]) -> (Double) -> CGFloat {
  let high = max(values.max() ?? 0, 0)
  let low = min(values.min() ?? 0, 0)
  let peak = max(high, -low)
  let magnitude = peak > 0 ? peak : 1
  let top = high / magnitude
  let extent = top - low / magnitude
  return { value in extent == 0 ? 1 : CGFloat((top - value / magnitude) / extent) }
}

/// Supply the same values in a readable table or list alongside the chart.
public struct NessieTrendChart: View {
  private let label: String
  private let series: [NessieTrendSeries]
  private let points: [NessieTrendPoint]
  @Environment(\.nessiePalette) private var palette

  public init(_ label: String, series: [NessieTrendSeries], points: [NessieTrendPoint]) {
    self.label = label
    self.series = series
    self.points = points
  }

  public var body: some View {
    let values = points.flatMap { $0.values.prefix(series.count) }.compactMap { $0 }.filter(\.isFinite)
    if !values.isEmpty, let first = points.first {
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        plot(position: trendScale(values))
          .frame(height: NessieSpace.s40 * 3)
          .accessibilityElement(children: .ignore)
          .accessibilityLabel(label)
        HStack {
          Text(first.label).nessieText(.caption)
          Spacer()
          if points.count > 1, let last = points.last { Text(last.label).nessieText(.caption) }
        }
        ForEach(series.indices, id: \.self) { index in
          Text(series[index].label).nessieText(.captionStrong).foregroundStyle(series[index].tone.fill(palette))
        }
      }
    }
  }

  private func plot(position: @escaping (Double) -> CGFloat) -> some View {
    Canvas { context, size in
      let group = size.width / CGFloat(points.count)
      let bar = group / CGFloat(series.count + 1)
      let baseline = position(0) * size.height
      var line = Path()
      line.move(to: CGPoint(x: 0, y: baseline))
      line.addLine(to: CGPoint(x: size.width, y: baseline))
      context.stroke(line, with: .color(palette.divider))
      for (index, point) in points.enumerated() {
        for (seriesIndex, item) in series.enumerated() {
          guard point.values.indices.contains(seriesIndex), let value = point.values[seriesIndex],
                value.isFinite else { continue }
          let y = position(value) * size.height
          let x = CGFloat(index) * group + (CGFloat(seriesIndex) + 0.5) * bar
          let rect = CGRect(x: x, y: min(y, baseline), width: bar, height: abs(y - baseline))
          context.fill(Path(rect), with: .color(item.tone.fill(palette)))
        }
      }
    }
  }
}
