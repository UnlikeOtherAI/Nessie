import Foundation

/// Where a day's entries stand in a grid of hours. The same arithmetic is in `hours.ts` and
/// `Hours.kt`; `tests/hours.json` holds the cases all three are checked with.
public enum FamHourMath {
  /// An entry in minutes from the day's midnight.
  public struct Span: Equatable, Sendable {
    public let key: String
    public let start: Int
    public let end: Int

    public init(key: String, start: Int, end: Int) {
      self.key = key
      self.start = start
      self.end = end
    }
  }

  /// `lane` of `lanes` side by side.
  public struct Place: Equatable, Sendable {
    public let key: String
    public let start: Int
    public let end: Int
    public var lane = 0
    public var lanes = 1
  }

  public static let day = 24 * 60
  /// Anything shorter is drawn this long, so its words fit on one line.
  public static let shortest = 30

  /// Entries that overlap stand side by side: each takes the first lane that is free, and a run of
  /// overlapping entries shares one number of lanes.
  public static func place(_ spans: [Span]) -> [Place] {
    var drawn = spans.enumerated().map { offset, span -> (offset: Int, place: Place) in
      let start = min(max(span.start, 0), day - shortest)
      return (offset, Place(key: span.key, start: start, end: max(min(span.end, day), start + shortest)))
    }.sorted {
      if $0.place.start != $1.place.start { return $0.place.start < $1.place.start }
      return $0.place.end != $1.place.end ? $0.place.end > $1.place.end : $0.offset < $1.offset
    }.map(\.place)
    var run: Range<Int> = 0..<0
    var lanes: [Int] = []
    func settle() { for index in run { drawn[index].lanes = lanes.count } }
    for index in drawn.indices {
      if lanes.allSatisfy({ $0 <= drawn[index].start }) {
        settle()
        run = index..<index
        lanes = []
      }
      let lane = lanes.firstIndex { $0 <= drawn[index].start } ?? lanes.count
      if lane == lanes.count { lanes.append(drawn[index].end) } else { lanes[lane] = drawn[index].end }
      drawn[index].lane = lane
      run = run.lowerBound..<(index + 1)
    }
    settle()
    return drawn
  }

  /// The whole hours to draw: 8 to 20, and wider when something starts earlier or ends later.
  /// `now`, in minutes, is given when today is drawn alone: the hours then open at the present one, and
  /// what ended before it is left out unless the `whole` day is asked for.
  public static func shown(_ spans: [Span], now: Int? = nil, whole: Bool = false) -> Range<Int> {
    let places = place(spans)
    let present = (now ?? 0) / 60
    let end = max(20, present + 1)
    var from = min(max(8, present), end - 3)
    // The last to end first, so an entry that is drawn brings in the ones it reaches.
    for place in places.sorted(by: { $0.end > $1.end }) where whole || place.end > min(present, from) * 60 {
      from = min(from, place.start / 60)
    }
    let last = places.map { ($0.end + 59) / 60 }.max() ?? end
    return from..<max(last, end)
  }

  /// The entries that stand in these hours; the others ended before them.
  public static func places(_ spans: [Span], in shown: Range<Int>) -> [Place] {
    place(spans).filter { $0.end > shown.lowerBound * 60 }
  }
}
