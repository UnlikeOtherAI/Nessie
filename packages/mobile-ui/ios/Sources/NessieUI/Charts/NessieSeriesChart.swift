import SwiftUI

public enum NessieSeriesShape: Sendable {
  case line, area, column
}

public enum NessieSeriesCurve: Sendable {
  case linear, smooth, step
}

/// Lines, areas or columns over one ordered axis. A press reads a place's values out, and each place is
/// an element of its own for VoiceOver.
public struct NessieSeriesChart: View {
  private let label: String
  private let categories: [String]
  private let series: [NessieChartSeries]
  private let shape: NessieSeriesShape
  private let curve: NessieSeriesCurve
  private let stacked: Bool
  private let domain: ClosedRange<Double>?
  private let positions: [Double]?
  private let placeNames: [String]?
  private let format: (Double) -> String
  private let axisFormat: ((Double) -> String)?

  @Environment(\.nessiePalette) private var palette
  @State private var picked: Int?

  /// `domain` fixes the axis, such as 0 to 100. `positions` places each category at a fraction of the
  /// width, for readings that are not evenly spaced in time. `placeNames` names each category in full for
  /// what is read out, where the axis name is short.
  public init(
    _ label: String, categories: [String], series: [NessieChartSeries], shape: NessieSeriesShape = .column,
    curve: NessieSeriesCurve = .linear, stacked: Bool = false, domain: ClosedRange<Double>? = nil,
    positions: [Double]? = nil, placeNames: [String]? = nil, format: @escaping (Double) -> String = { $0.formatted() },
    axisFormat: ((Double) -> String)? = nil
  ) {
    self.label = label
    self.categories = categories
    self.series = series
    self.shape = shape
    self.curve = curve
    self.stacked = stacked
    self.domain = domain
    self.positions = positions
    self.placeNames = placeNames
    self.format = format
    self.axisFormat = axisFormat
  }

  private var layers: [ChartLayer] {
    chartLayers(series.map(\.values), count: categories.count, stacked: stacked && shape != .line)
  }

  private func ticks(_ layers: [ChartLayer]) -> [Double] {
    if let domain { return [domain.lowerBound, (domain.lowerBound + domain.upperBound) / 2, domain.upperBound] }
    return chartTicks(layers.flatMap { $0.top.compactMap { $0 } })
  }

  /// Each category's place across the plot.
  private var across: [Double] {
    if let positions, positions.count == categories.count { return positions }
    let count = categories.count
    if shape == .column { return categories.indices.map { (Double($0) + 0.5) / Double(count) } }
    return categories.indices.map { count == 1 ? 0.5 : Double($0) / Double(count - 1) }
  }

  private func reading(_ place: Int) -> String {
    let values = series.compactMap { line -> String? in
      guard line.values.indices.contains(place), let value = line.values[place], value.isFinite else { return nil }
      return series.count == 1 ? format(value) : line.label + " " + format(value)
    }
    let name = placeNames.flatMap { $0.indices.contains(place) ? $0[place] : nil } ?? categories[place]
    return name + ": " + (values.isEmpty ? "—" : values.joined(separator: ", "))
  }

  public var body: some View {
    let layers = layers
    if layers.contains(where: { $0.top.contains { $0 != nil } }) {
      let ticks = ticks(layers)
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        HStack(alignment: .top, spacing: NessieSpace.s6) {
          axis(ticks)
          VStack(spacing: NessieSpace.s4) {
            plot(layers, ticks)
            names
          }
        }
        // A time axis and its values read left to right in every language.
        .environment(\.layoutDirection, .leftToRight)
        if series.count > 1 { NessieChartLegend(keys: series.map { NessieChartKey(label: $0.label, tone: $0.tone) }) }
        if let picked, categories.indices.contains(picked) {
          Text(reading(picked)).nessieText(.caption, .ink)
        }
      }
      .accessibilityRepresentation {
        VStack {
          Text(label)
          ForEach(categories.indices, id: \.self) { Text(reading($0)) }
        }
      }
    }
  }

  private var plotHeight: CGFloat { NessieSpace.s40 * 4 }

  private func axis(_ ticks: [Double]) -> some View {
    VStack(alignment: .trailing, spacing: NessieSpace.s0) {
      ForEach(Array(ticks.reversed().enumerated()), id: \.offset) { index, tick in
        if index > 0 { Spacer(minLength: NessieSpace.s0) }
        Text((axisFormat ?? format)(tick)).nessieText(.micro, .inkSubtle).lineLimit(1)
      }
    }
    .frame(height: plotHeight)
  }

  /// A name stands under its own place. A few columns share the width and shorten a name that is too long.
  @ViewBuilder private var names: some View {
    let slots = chartLabelSlots(categories.count, limit: shape == .column ? 6 : 4)
    if shape == .column, positions == nil, slots.count == categories.count {
      HStack(alignment: .top, spacing: NessieSpace.s2) {
        ForEach(slots, id: \.self) { name($0).frame(maxWidth: .infinity) }
      }
    } else {
      let across = across
      name(0).hidden().frame(maxWidth: .infinity).overlay {
        Canvas { context, size in
          let drawn = slots.compactMap { place in context.resolveSymbol(id: place).map { (place, $0) } }
          let starts = chartNameStarts(
            centres: drawn.map { centre(across[$0.0], size.width) }, widths: drawn.map { $0.1.size.width },
            across: size.width, gap: NessieSpace.s8)
          for (index, start) in starts.enumerated() {
            if let start { context.draw(drawn[index].1, at: CGPoint(x: start, y: 0), anchor: .topLeading) }
          }
        } symbols: {
          ForEach(slots, id: \.self) { name($0).tag($0) }
        }
      }
    }
  }

  private func name(_ place: Int) -> some View {
    Text(categories[place]).nessieText(.micro, .inkSubtle).lineLimit(1)
  }

  /// Where a place is drawn: a line keeps half a dot clear of both edges.
  private func centre(_ fraction: Double, _ width: CGFloat) -> CGFloat {
    let edge = shape == .column ? 0 : NessieSpace.s4
    return edge + CGFloat(fraction) * (width - edge * 2)
  }

  private func plot(_ layers: [ChartLayer], _ ticks: [Double]) -> some View {
    GeometryReader { geometry in
      Canvas { context, size in draw(context, size, layers, ticks) }
        .contentShape(Rectangle())
        .onTapGesture { point in
          let place = chartNearest(point.x / max(geometry.size.width, 1), positions: across)
          picked = place == picked ? nil : place
        }
    }
    .frame(height: plotHeight)
  }

  private func draw(_ context: GraphicsContext, _ size: CGSize, _ layers: [ChartLayer], _ ticks: [Double]) {
    let low = ticks.first ?? 0
    let high = ticks.last ?? 1
    func height(_ value: Double) -> CGFloat { CGFloat(chartPosition(value, low: low, high: high)) * size.height }
    for tick in ticks {
      var rule = Path()
      rule.move(to: CGPoint(x: 0, y: height(tick)))
      rule.addLine(to: CGPoint(x: size.width, y: height(tick)))
      context.stroke(rule, with: .color(palette.divider), lineWidth: NessieSize.borderWidth)
    }
    if let picked, across.indices.contains(picked) {
      var rule = Path()
      rule.move(to: CGPoint(x: across[picked] * size.width, y: 0))
      rule.addLine(to: CGPoint(x: across[picked] * size.width, y: size.height))
      context.stroke(rule, with: .color(palette.borderStrong), lineWidth: NessieSize.borderWidth)
    }
    if shape == .column {
      columns(context, size, layers, height)
    } else {
      lines(context, size, layers, height)
    }
  }

  private func columns(
    _ context: GraphicsContext, _ size: CGSize, _ layers: [ChartLayer], _ height: (Double) -> CGFloat
  ) {
    let group = size.width / CGFloat(categories.count)
    let beside = stacked ? 1 : layers.count
    let bar = min(group * 0.7 / CGFloat(beside), NessieSpace.s24)
    let places = across
    for (index, layer) in layers.enumerated() {
      for (place, value) in layer.top.enumerated() {
        guard let value else { continue }
        let start = CGFloat(places[place]) * size.width - bar * CGFloat(beside) / 2
          + (stacked ? 0 : bar * CGFloat(index))
        let from = height(layer.base[place])
        let end = height(value)
        let rect = CGRect(x: start, y: min(from, end), width: bar, height: abs(end - from))
        context.fill(Path(rect), with: .color(series[index].tone.color(palette)))
      }
    }
  }

  private func lines(
    _ context: GraphicsContext, _ size: CGSize, _ layers: [ChartLayer], _ height: (Double) -> CGFloat
  ) {
    let dot = NessieSpace.s4
    let places = across
    func point(_ place: Int, _ value: Double) -> CGPoint {
      CGPoint(x: centre(places[place], size.width), y: height(value))
    }
    for (index, layer) in layers.enumerated() {
      let color = series[index].tone.color(palette)
      for run in chartRuns(layer.top) {
        let top = run.map { point($0, layer.top[$0] ?? 0) }
        if run.count == 1 {
          context.fill(circle(top[0], dot), with: .color(color))
          continue
        }
        var line = Path()
        line.move(to: top[0])
        trace(&line, top)
        if shape == .area {
          var area = line
          let base = run.reversed().map { point($0, layer.base[$0]) }
          area.addLine(to: base[0])
          trace(&area, base)
          area.closeSubpath()
          context.fill(area, with: .color(color.opacity(stacked ? 0.28 : 0.22)))
        }
        context.stroke(line, with: .color(color), style: StrokeStyle(lineWidth: NessieSpace.s2, lineCap: .round))
      }
      // One series ends in a dot, so the eye lands on “now”.
      if layers.count == 1, let last = layer.top.last, let value = last {
        context.fill(circle(point(categories.count - 1, value), dot), with: .color(color))
      }
    }
  }

  private func circle(_ centre: CGPoint, _ radius: CGFloat) -> Path {
    Path(ellipseIn: CGRect(x: centre.x - radius, y: centre.y - radius, width: radius * 2, height: radius * 2))
  }

  /// Continues a path, which stands on the first point, straight, in steps or as a smooth curve.
  private func trace(_ path: inout Path, _ points: [CGPoint]) {
    let slopes = curve == .smooth ? chartSlopes(points) : []
    for index in points.indices.dropFirst() {
      let from = points[index - 1]
      let end = points[index]
      switch curve {
      case .step:
        let middle = (from.x + end.x) / 2
        path.addLine(to: CGPoint(x: middle, y: from.y))
        path.addLine(to: CGPoint(x: middle, y: end.y))
        path.addLine(to: end)
      case .smooth:
        let third = (end.x - from.x) / 3
        path.addCurve(
          to: end, control1: CGPoint(x: from.x + third, y: from.y + third * slopes[index - 1]),
          control2: CGPoint(x: end.x - third, y: end.y - third * slopes[index]))
      case .linear: path.addLine(to: end)
      }
    }
  }
}
