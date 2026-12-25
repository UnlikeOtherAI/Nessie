import SwiftUI

/// The run of one number without axes: a line, the area under it and a dot on the last value.
/// `label` says what it shows, with the ends in words.
public struct NessieSparkline: View {
  private let label: String
  private let values: [Double]
  private let tone: NessieChartTone
  @Environment(\.nessiePalette) private var palette

  public init(_ label: String, values: [Double], tone: NessieChartTone = .series(0)) {
    self.label = label
    self.values = values
    self.tone = tone
  }

  public var body: some View {
    let finite = values.filter(\.isFinite)
    if finite.count > 1 {
      Canvas { context, size in
        let low = finite.min() ?? 0
        let extent = (finite.max() ?? low) - low
        let edge = NessieSpace.s4
        let points = finite.enumerated().map { index, value in
          // A flat series is a level line through the middle, not one along the floor.
          let share = extent > 0 ? (value - low) / extent : 0.5
          return CGPoint(
            x: edge + CGFloat(index) / CGFloat(finite.count - 1) * (size.width - edge * 2),
            y: size.height - edge - CGFloat(share) * (size.height - edge * 2))
        }
        var line = Path()
        line.addLines(points)
        var area = line
        area.addLine(to: CGPoint(x: points[points.count - 1].x, y: size.height))
        area.addLine(to: CGPoint(x: points[0].x, y: size.height))
        area.closeSubpath()
        let color = tone.color(palette)
        context.fill(area, with: .color(color.opacity(0.12)))
        context.stroke(line, with: .color(color), style: StrokeStyle(lineWidth: NessieSpace.s2, lineJoin: .round))
        let last = points[points.count - 1]
        let dot = CGRect(x: last.x - edge, y: last.y - edge, width: edge * 2, height: edge * 2)
        context.fill(Path(ellipseIn: dot), with: .color(color))
      }
      .frame(height: NessieSpace.s40)
      .environment(\.layoutDirection, .leftToRight)
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(label)
    }
  }
}
