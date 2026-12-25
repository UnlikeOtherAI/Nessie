import SwiftUI

/// Horizontal bars, a row for each category, with every value written out. Several series sit under one
/// another or end to end; values below zero run the other way.
public struct NessieBarRows: View {
  private let categories: [String]
  private let series: [NessieChartSeries]
  private let stacked: Bool
  private let format: (Double) -> String
  @Environment(\.nessiePalette) private var palette

  public init(
    categories: [String], series: [NessieChartSeries], stacked: Bool = false,
    format: @escaping (Double) -> String = { $0.formatted() }
  ) {
    self.categories = categories
    self.series = series
    self.stacked = stacked
    self.format = format
  }

  public var body: some View {
    let layers = chartLayers(series.map(\.values), count: categories.count, stacked: stacked)
    let ends = layers.flatMap { $0.top.compactMap { $0 } }
    let low = min(ends.min() ?? 0, 0)
    let high = max(ends.max() ?? 0, 0)
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if series.count > 1 {
        NessieChartLegend(keys: series.map { NessieChartKey(label: $0.label, tone: $0.tone) })
      }
      ForEach(categories.indices, id: \.self) { place in
        row(place, layers, low, high)
      }
    }
  }

  private func text(_ place: Int, _ index: Int) -> String {
    let values = series[index].values
    guard values.indices.contains(place), let value = values[place], value.isFinite else { return "—" }
    return format(value)
  }

  /// As wide as the longest value of all, so that every bar is measured on a track of one length.
  private func figure(_ value: String) -> some View {
    let all = categories.indices.flatMap { place in series.indices.map { text(place, $0) } }
    return ZStack(alignment: .trailing) {
      Text(all.max { $0.count < $1.count } ?? "").nessieText(.micro, .ink).monospacedDigit().hidden()
      Text(value).nessieText(.micro, .ink).monospacedDigit()
    }
  }

  private func row(_ place: Int, _ layers: [ChartLayer], _ low: Double, _ high: Double) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s2) {
      HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s12) {
        Text(categories[place]).nessieText(.caption, .inkMuted)
        Spacer(minLength: NessieSpace.s0)
        if series.count == 1 { Text(text(place, 0)).nessieText(.captionStrong, .ink).monospacedDigit() }
      }
      if stacked {
        track(series.indices.map { (layers[$0], $0) }, place, low, high)
        if series.count > 1 {
          Text(series.indices.map { series[$0].label + " " + text(place, $0) }.joined(separator: " · "))
            .nessieText(.micro, .inkSubtle)
        }
      } else {
        ForEach(series.indices, id: \.self) { index in
          HStack(spacing: NessieSpace.s8) {
            track([(layers[index], index)], place, low, high)
            if series.count > 1 { figure(text(place, index)) }
          }
        }
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(categories[place])
    .accessibilityValue(series.indices.map { index in
      series.count == 1 ? text(place, index) : series[index].label + " " + text(place, index)
    }.joined(separator: ", "))
  }

  private func track(_ bars: [(ChartLayer, Int)], _ place: Int, _ low: Double, _ high: Double) -> some View {
    // Canvas is not mirrored, so right-to-left reading is left to the words around it.
    Canvas { context, size in
      let whole = Path(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: size.height / 2)
      context.fill(whole, with: .color(palette.surfaceSunken))
      for (layer, index) in bars {
        guard let top = layer.top[place] else { continue }
        let bar = chartBar(base: layer.base[place], value: top, low: low, high: high)
        let rect = CGRect(
          x: CGFloat(bar.start) * size.width, y: 0, width: CGFloat(bar.length) * size.width, height: size.height)
        context.fill(Path(rect), with: .color(series[index].tone.color(palette)))
      }
    }
    .frame(height: NessieSpace.s8)
    .clipShape(Capsule())
  }
}
