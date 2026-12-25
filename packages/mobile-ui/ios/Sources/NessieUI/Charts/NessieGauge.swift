import SwiftUI

/// A half ring filled to the share of a target reached. `value` sits inside it and `caption` under it.
public struct NessieGauge: View {
  private let label: String
  private let ratio: Double?
  private let value: String
  private let caption: String
  private let tone: NessieChartTone
  @Environment(\.nessiePalette) private var palette

  /// `ratio` runs from 0 to 1; nil draws the empty ring, for no target.
  public init(_ label: String, ratio: Double?, value: String, caption: String, tone: NessieChartTone = .series(0)) {
    self.label = label
    self.ratio = ratio
    self.value = value
    self.caption = caption
    self.tone = tone
  }

  public var body: some View {
    ZStack(alignment: .bottom) {
      Canvas { context, size in
        let width = NessieSpace.s8
        let radius = size.width / 2 - width / 2
        let centre = CGPoint(x: size.width / 2, y: size.height - width / 2)
        let style = StrokeStyle(lineWidth: width, lineCap: .round)
        func arc(_ part: Double) -> Path {
          var path = Path()
          path.addArc(
            center: centre, radius: radius, startAngle: .degrees(180), endAngle: .degrees(180 + 180 * part),
            clockwise: false)
          return path
        }
        context.stroke(arc(1), with: .color(palette.divider), style: style)
        if let ratio, ratio > 0 { context.stroke(arc(min(ratio, 1)), with: .color(tone.color(palette)), style: style) }
      }
      .frame(width: NessieSpace.s40 * 4, height: NessieSpace.s40 * 2 + NessieSpace.s8)
      .environment(\.layoutDirection, .leftToRight)
      VStack(spacing: NessieSpace.s0) {
        Text(value).nessieText(.title, .ink).lineLimit(1).minimumScaleFactor(0.5)
        Text(caption).nessieText(.caption, .inkMuted)
      }
    }
    .frame(maxWidth: .infinity)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel([label, value, caption].joined(separator: ", "))
  }
}
