import SwiftUI

/// What colours a mark: its place among the series, a status, or the rest folded together.
public enum NessieChartTone: Equatable, Sendable {
  case series(Int)
  case status(NessieTone)
  case other

  /// Past the twelfth series the colours come round again; names and values still tell them apart.
  func color(_ palette: NessiePalette) -> Color {
    let dark = palette.scheme == .dark
    switch self {
    case .series(let index):
      let colors = dark ? NessieSeriesColors.dark : NessieSeriesColors.light
      return colors[((index % colors.count) + colors.count) % colors.count]
    case .status(let tone): return tone.fill(palette)
    case .other: return dark ? NessieSeriesColors.darkOther : NessieSeriesColors.lightOther
    }
  }
}

/// One named series: a value, or a gap, for each category.
public struct NessieChartSeries {
  public let label: String
  public let tone: NessieChartTone
  public let values: [Double?]

  public init(_ label: String, tone: NessieChartTone, values: [Double?]) {
    self.label = label
    self.tone = tone
    self.values = values
  }
}

struct NessieChartKey {
  let label: String
  let tone: NessieChartTone
  var value: String?
}

/// What each colour stands for, in words.
struct NessieChartLegend: View {
  let keys: [NessieChartKey]
  @Environment(\.nessiePalette) private var palette

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      ForEach(Array(keys.enumerated()), id: \.offset) { _, key in
        HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s6) {
          Circle().fill(key.tone.color(palette))
            .frame(width: NessieSize.dot, height: NessieSize.dot)
            .accessibilityHidden(true)
          Text(key.label).nessieText(.caption, .inkMuted)
          if let value = key.value {
            Spacer(minLength: NessieSpace.s8)
            Text(value).nessieText(.captionStrong, .ink).monospacedDigit()
          }
        }
        .accessibilityElement(children: .combine)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
}
