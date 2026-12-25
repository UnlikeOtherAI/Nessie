import SwiftUI

/// One point: its place on the two axes and what it is.
public struct NessieScatterPoint {
  let label: String
  let across: Double
  let upward: Double

  public init(_ label: String, across: Double, upward: Double) {
    self.label = label
    self.across = across
    self.upward = upward
  }
}

/// Points on two numeric axes. A press reads the nearest point out; each is an element for VoiceOver.
public struct NessieScatterChart: View {
  private let label: String
  private let points: [NessieScatterPoint]
  private let acrossTitle: String
  private let upwardTitle: String
  private let tone: NessieChartTone
  private let acrossFormat: (Double) -> String
  private let upwardFormat: (Double) -> String

  @Environment(\.nessiePalette) private var palette
  @State private var picked: Int?

  public init(
    _ label: String, points: [NessieScatterPoint], acrossTitle: String, upwardTitle: String,
    tone: NessieChartTone = .series(0), acrossFormat: @escaping (Double) -> String = { $0.formatted() },
    upwardFormat: @escaping (Double) -> String = { $0.formatted() }
  ) {
    self.label = label
    self.points = points
    self.acrossTitle = acrossTitle
    self.upwardTitle = upwardTitle
    self.tone = tone
    self.acrossFormat = acrossFormat
    self.upwardFormat = upwardFormat
  }

  private func reading(_ index: Int) -> String {
    let point = points[index]
    return "\(point.label): \(acrossTitle) \(acrossFormat(point.across)), \(upwardTitle) \(upwardFormat(point.upward))"
  }

  public var body: some View {
    if !points.isEmpty {
      let across = chartTicks(points.map(\.across))
      let upward = chartTicks(points.map(\.upward))
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        Text(upwardTitle).nessieText(.micro, .inkSubtle)
        HStack(alignment: .top, spacing: NessieSpace.s6) {
          VStack(alignment: .trailing) {
            Text(upwardFormat(upward.last ?? 0))
            Spacer()
            Text(upwardFormat(upward.first ?? 0))
          }
          .nessieText(.micro, .inkSubtle)
          .frame(height: NessieSpace.s40 * 4)
          VStack(spacing: NessieSpace.s4) {
            plot(across, upward)
            HStack {
              Text(acrossFormat(across.first ?? 0))
              Spacer()
              Text(acrossTitle)
              Spacer()
              Text(acrossFormat(across.last ?? 0))
            }
            .nessieText(.micro, .inkSubtle)
          }
        }
        .environment(\.layoutDirection, .leftToRight)
        if let picked, points.indices.contains(picked) { Text(reading(picked)).nessieText(.caption, .ink) }
      }
      .accessibilityRepresentation {
        VStack {
          Text(label)
          ForEach(points.indices, id: \.self) { Text(reading($0)) }
        }
      }
    }
  }

  private func plot(_ across: [Double], _ upward: [Double]) -> some View {
    GeometryReader { geometry in
      let radius = NessieSpace.s4
      let places = points.map { point in
        let right = 1 - chartPosition(point.across, low: across.first ?? 0, high: across.last ?? 1)
        let down = chartPosition(point.upward, low: upward.first ?? 0, high: upward.last ?? 1)
        return CGPoint(
          x: radius + CGFloat(right) * (geometry.size.width - radius * 2),
          y: radius + CGFloat(down) * (geometry.size.height - radius * 2))
      }
      Canvas { context, size in
        var axes = Path()
        axes.move(to: .zero)
        axes.addLine(to: CGPoint(x: 0, y: size.height))
        axes.addLine(to: CGPoint(x: size.width, y: size.height))
        context.stroke(axes, with: .color(palette.divider), lineWidth: NessieSize.borderWidth)
        for (index, place) in places.enumerated() {
          let size = index == picked ? radius * 1.75 : radius
          let dot = CGRect(x: place.x - size, y: place.y - size, width: size * 2, height: size * 2)
          context.fill(Path(ellipseIn: dot), with: .color(tone.color(palette)))
          context.stroke(Path(ellipseIn: dot), with: .color(palette.surface), lineWidth: NessieSize.borderWidth)
        }
      }
      .contentShape(Rectangle())
      .onTapGesture { touch in
        let nearest = places.indices.min {
          hypot(places[$0].x - touch.x, places[$0].y - touch.y)
            < hypot(places[$1].x - touch.x, places[$1].y - touch.y)
        }
        picked = nearest == picked ? nil : nearest
      }
    }
    .frame(height: NessieSpace.s40 * 4)
  }
}
