import CoreGraphics
import Foundation

// The arithmetic of the charts, the same in the three halves and tested on its own.

/// Round steps from the lowest value to the highest, always with zero in the range.
func chartTicks(_ values: [Double], count: Int = 4) -> [Double] {
  let finite = values.filter(\.isFinite)
  let low = min(finite.min() ?? 0, 0)
  var high = max(finite.max() ?? 0, 0)
  if high == low { high = low + 1 }
  let raw = high / Double(count) - low / Double(count)
  guard raw.isFinite, raw > 0 else { return [low, high] }
  let magnitude = pow(10, floor(log10(raw)))
  let step = ([1, 2, 2.5, 5, 10].first { $0 * magnitude >= raw * 0.999 } ?? 10) * magnitude
  let first = Int(floor(low / step + 1e-9))
  let last = Int(ceil(high / step - 1e-9))
  return (first...last).map { Double($0) * step }
}

/// Position measured from the top of an axis running from the first tick to the last.
func chartPosition(_ value: Double, low: Double, high: Double) -> Double {
  let scale = max(abs(low), abs(high), 1)
  let extent = high / scale - low / scale
  return extent == 0 ? 1 : (high / scale - value / scale) / extent
}

/// Where one series starts and ends at each place.
struct ChartLayer: Equatable {
  let base: [Double]
  let top: [Double?]
}

/// Stacked series sit on the ones before them; a missing value adds nothing.
func chartLayers(_ series: [[Double?]], count: Int, stacked: Bool) -> [ChartLayer] {
  var totals = [Double](repeating: 0, count: count)
  return series.map { values in
    let base = stacked ? totals : [Double](repeating: 0, count: count)
    let top: [Double?] = (0..<count).map { place in
      guard values.indices.contains(place), let value = values[place], value.isFinite else { return nil }
      return base[place] + value
    }
    if stacked {
      for (place, value) in top.enumerated() {
        if let value { totals[place] = value }
      }
    }
    return ChartLayer(base: base, top: top)
  }
}

/// The unbroken runs of a series: points either side of a gap are not joined.
func chartRuns(_ values: [Double?]) -> [[Int]] {
  values.indices.split { values[$0] == nil }.map(Array.init)
}

/// Fritsch–Carlson slopes: a smooth curve that never overshoots its own points.
func chartSlopes(_ points: [CGPoint]) -> [CGFloat] {
  guard points.count > 1 else { return points.map { _ in 0 } }
  let secants: [CGFloat] = zip(points, points.dropFirst()).map { from, end in
    end.x == from.x ? 0 : (end.y - from.y) / (end.x - from.x)
  }
  return points.indices.map { index in
    let before = secants[max(index - 1, 0)]
    let after = secants[min(index, secants.count - 1)]
    return before * after <= 0 ? 0 : 2 * before * after / (before + after)
  }
}

/// Which places of an axis are named: all of them when there is room, else the ends and evenly between.
func chartLabelSlots(_ count: Int, limit: Int) -> [Int] {
  guard count > limit, limit > 1 else { return Array(0..<max(count, 0)) }
  return (0..<limit).map { $0 * (count - 1) / (limit - 1) }
}

/// Where each name starts under the place it is centred on, kept inside the axis. The ends come first; one that
/// would touch a name already there has none.
func chartNameStarts(centres: [Double], widths: [Double], across: Double, gap: Double) -> [Double?] {
  let starts = zip(centres, widths).map { min(max($0 - $1 / 2, 0), max(across - $1, 0)) }
  guard let end = starts.last else { return [] }
  var edge = -Double.infinity
  return starts.indices.map { index in
    let isEnd = index == starts.count - 1
    guard starts[index] >= edge, isEnd || index == 0 || starts[index] + widths[index] + gap <= end else { return nil }
    edge = starts[index] + widths[index] + gap
    return starts[index]
  }
}

/// The place closest to a fraction across the plot.
func chartNearest(_ fraction: Double, positions: [Double]) -> Int? {
  positions.indices.min { abs(positions[$0] - fraction) < abs(positions[$1] - fraction) }
}

/// One horizontal bar as fractions of the track: where it starts and how long it is.
func chartBar(base: Double, value: Double, low: Double, high: Double) -> (start: Double, length: Double) {
  let extent = high - low
  guard extent > 0 else { return (0, 0) }
  let from = (base - low) / extent
  let end = (value - low) / extent
  return (min(from, end), abs(end - from))
}

/// Each slice's start and sweep in degrees, clockwise from the top. Nothing below zero is a slice.
func chartSectors(_ values: [Double]) -> [(start: Double, sweep: Double)] {
  let sizes = values.map { $0.isFinite && $0 > 0 ? $0 : 0 }
  let total = sizes.reduce(0, +)
  var start = 0.0
  return sizes.map { size in
    let sweep = total > 0 ? size / total * 360 : 0
    defer { start += sweep }
    return (start, sweep)
  }
}
