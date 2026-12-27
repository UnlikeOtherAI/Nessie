import NessieUI
import SwiftUI

/// Something in a day: at a time, or, on the shelf above the hours, lasting the day or to be done on it.
public struct FamHourEntry: Identifiable {
  public let id: String
  public let title: String
  /// "17:00-17:30", under the title where there is room.
  public let time: String?
  public let start: Int
  public let end: Int
  public let colour: FamPersonColour
  /// Everything the block says, for VoiceOver.
  public let label: String
  public var isJob = false
  public var isDone = false
  /// It has ended.
  public var isOver = false
  /// It overlaps another of the same person's.
  public var isClash = false
  /// Just added.
  public var isMarked = false
  public var action: (() -> Void)?

  /// `start` and `end` are minutes from the day's midnight; an entry on the shelf leaves them out.
  public init(
    id: String, _ title: String, time: String? = nil, start: Int = 0, end: Int = 0, colour: FamPersonColour,
    label: String, action: (() -> Void)? = nil
  ) {
    self.id = id
    self.title = title
    self.time = time
    self.start = start
    self.end = end
    self.colour = colour
    self.label = label
    self.action = action
  }
}

public struct FamHoursDay: Identifiable {
  public let id: String
  /// "Thu".
  public let name: String
  /// "24".
  public let date: String
  public let isToday: Bool
  /// What lasts the whole day, and what is to be done on it.
  public let shelf: [FamHourEntry]
  public let entries: [FamHourEntry]
  /// What a press on an empty hour does, in words.
  public let addLabel: String
  public let add: () -> Void

  public init(
    id: String, name: String, date: String, isToday: Bool, shelf: [FamHourEntry], entries: [FamHourEntry],
    addLabel: String, add: @escaping () -> Void
  ) {
    self.id = id
    self.name = name
    self.date = date
    self.isToday = isToday
    self.shelf = shelf
    self.entries = entries
    self.addLabel = addLabel
    self.add = add
  }
}

/// A gutter for the hours, then columns whose widths follow their weights. Every row of a week
/// lies on the same tracks.
private struct FamTracks: Layout {
  let gutter: CGFloat
  let weights: [CGFloat]

  private func widths(_ width: CGFloat) -> [CGFloat] {
    let whole = max(weights.reduce(0, +), 1)
    return [gutter] + weights.map { max(width - gutter, 0) * $0 / whole }
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.width ?? 320
    let height = zip(subviews, widths(width)).map { view, track in
      view.sizeThatFits(ProposedViewSize(width: track, height: nil)).height
    }.max() ?? 0
    return CGSize(width: width, height: height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var left = bounds.minX
    for (view, track) in zip(subviews, widths(bounds.width)) {
      view.place(
        at: CGPoint(x: left, y: bounds.minY), proposal: ProposedViewSize(width: track, height: bounds.height))
      left += track
    }
  }
}

/// A day, or seven beside each other, against the clock. Above the hours stands what has none:
/// whole days and jobs. Overlapping entries stand side by side. In a week the day in hand is
/// drawn wider than the others. Today by itself opens at the present hour, with what is over
/// behind a press.
public struct FamHours: View {
  @Environment(\.famPalette) private var palette
  @Environment(\.famHasLongTimes) private var longTimes
  @ScaledMetric(relativeTo: .body) private var unit: CGFloat = 1
  @State private var width: CGFloat = 0
  /// The day whose earlier hours somebody asked for.
  @State private var whole: String?
  private let days: [FamHoursDay]
  private let shelfLabel: String
  private let now: Int?
  private let wide: String?
  private let earlierLabel: (Int) -> String
  private let hourLabel: (Int) -> String

  /// Under this many minutes a block has room for one line.
  private static let oneLine = 45
  /// A narrower block writes its words smaller and leaves its time to the hours beside it.
  private var roomy: CGFloat { longTimes ? 132 : 104 }

  /// `hourLabel` says "17:00" for 17. `now` is minutes since midnight, for the line on today.
  /// `wide` is the day drawn wider. `earlierLabel` says "Earlier (2)" for what ended before the hours shown.
  public init(
    _ days: [FamHoursDay], shelfLabel: String, now: Int?, wide: String? = nil,
    earlierLabel: @escaping (Int) -> String, hourLabel: @escaping (Int) -> String
  ) {
    self.days = days
    self.shelfLabel = shelfLabel
    self.now = now
    self.wide = wide
    self.earlierLabel = earlierLabel
    self.hourLabel = hourLabel
  }

  private var isWeek: Bool { days.count > 1 }
  private var hour: CGFloat { FamSize.hour * unit }

  private func spans(_ day: FamHoursDay) -> [FamHourMath.Span] {
    day.entries.map { FamHourMath.Span(key: $0.id, start: $0.start, end: $0.end) }
  }

  private var weights: [CGFloat] { days.map { isWeek && $0.id == wide ? 1.8 : 1 } }
  private var tracks: FamTracks { FamTracks(gutter: FamSize.gutter * unit, weights: weights) }

  /// A block narrower than this many times `roomy` has no room for its time beside its title.
  private static let beside: CGFloat = 1.7

  /// Whether a block of this day is narrower than `roomy`, or than so many times it.
  private func isTight(_ day: FamHoursDay, lanes: Int = 1, times: CGFloat = 1) -> Bool {
    let share = (day.id == wide && isWeek ? 1.8 : 1) / weights.reduce(0, +)
    return width > 0 && (width - FamSize.gutter * unit) * share / CGFloat(lanes) < roomy * times * unit
  }

  /// The hours to draw, and how many entries ended before them.
  private var hours: (shown: Range<Int>, earlier: Int) {
    let all = days.flatMap(spans)
    let today = days.first.flatMap { !isWeek && $0.isToday ? $0.id : nil }
    let shown = FamHourMath.shown(all, now: today == nil ? nil : now, whole: today != nil && today == whole)
    return (shown, all.count - FamHourMath.places(all, in: shown).count)
  }

  public var body: some View {
    let hours = hours
    let shown = hours.shown
    VStack(alignment: .leading, spacing: 0) {
      if isWeek {
        tracks {
          Color.clear.frame(height: 1)
          ForEach(days) { heading($0) }
        }
        Rectangle().fill(palette.line).frame(height: 1)
      }
      if days.contains(where: { !$0.shelf.isEmpty }) {
        tracks {
          Text(shelfLabel).famText(.small, \.inkMuted).padding(.top, 7).padding(.trailing, FamSpace.tight)
            .lineLimit(2).minimumScaleFactor(0.8)
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .accessibilityAddTraits(.isHeader)
          ForEach(days) { shelf($0) }
        }
        if isWeek { Rectangle().fill(palette.line).frame(height: 1) } else { Color.clear.frame(height: 10) }
      }
      if hours.earlier > 0 {
        FamLink(earlierLabel(hours.earlier)) { whole = days.first?.id }
          .padding(.leading, FamSize.gutter * unit).padding(.top, 6).padding(.bottom, 16)
      }
      tracks {
        axis(shown)
        ForEach(days) { column($0, shown) }
      }
      .padding(.top, 9 * unit)
    }
    .background {
      GeometryReader { room in
        Color.clear.onAppear { width = room.size.width }.onChange(of: room.size.width) { _, next in width = next }
      }
    }
    .accessibilityElement(children: .contain)
  }

  @ViewBuilder private var edge: some View {
    if isWeek { Rectangle().fill(palette.line).frame(width: 1) }
  }

  private func heading(_ day: FamHoursDay) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(day.name).famText(.note, day.isToday ? \.link : \.inkMuted).lineLimit(1).minimumScaleFactor(0.7)
      Text(day.date).famText(.section, day.isToday ? \.link : \.ink, weight: .medium).monospacedDigit()
    }
    .padding(FamSpace.small)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .overlay(alignment: .leading) { edge }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }

  private func shelf(_ day: FamHoursDay) -> some View {
    VStack(spacing: FamSpace.tight) {
      ForEach(day.shelf) { entry in
        FamBlock(entry: entry, shape: .shelf, isTight: isTight(day), isNarrow: isTight(day, times: Self.beside))
      }
    }
    .padding(.vertical, isWeek ? 6 : 0)
    .padding(.horizontal, isWeek ? FamSpace.tight : 0)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .overlay(alignment: .leading) { edge }
  }

  private func axis(_ shown: Range<Int>) -> some View {
    ZStack(alignment: .topLeading) {
      Color.clear
      ForEach(Array(shown), id: \.self) { value in
        Text(hourLabel(value)).famText(.small, \.inkMuted).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
          .frame(width: FamSize.gutter * unit - 6, height: 20 * unit, alignment: .leading)
          .offset(y: CGFloat(value - shown.lowerBound) * hour - 10 * unit)
      }
    }
    .frame(height: CGFloat(shown.count) * hour)
    .accessibilityHidden(true)
  }

  private func column(_ day: FamHoursDay, _ shown: Range<Int>) -> some View {
    let places = FamHourMath.places(spans(day), in: shown)
    let entries = Dictionary(day.entries.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let top = { (minutes: Int) in (CGFloat(minutes) / 60 - CGFloat(shown.lowerBound)) * hour }
    return GeometryReader { room in
      ZStack(alignment: .topLeading) {
        Button(action: day.add) { lines(shown) }.buttonStyle(.plain).accessibilityLabel(day.addLabel)
        ForEach(places, id: \.key) { place in
          if let entry = entries[place.key] {
            let width = room.size.width / CGFloat(place.lanes)
            FamBlock(
              entry: entry, shape: place.end - place.start < Self.oneLine ? .line : .full,
              isTight: isTight(day, lanes: place.lanes),
              isNarrow: isTight(day, lanes: place.lanes, times: Self.beside))
              .frame(width: max(width - 1, 0), height: max(CGFloat(place.end - place.start) / 60 * hour - 1, 0))
              .offset(x: CGFloat(place.lane) * width, y: top(place.start))
          }
        }
        if day.isToday, let now, now >= shown.lowerBound * 60, now <= shown.upperBound * 60 {
          nowLine.offset(x: -4, y: top(now) - 4)
        }
      }
    }
    .frame(height: CGFloat(shown.count) * hour)
    .overlay(alignment: .leading) { edge }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("fam.hours." + day.id)
  }

  /// A line for each hour, and the empty day under the blocks to press.
  private func lines(_ shown: Range<Int>) -> some View {
    VStack(spacing: 0) {
      ForEach(Array(shown), id: \.self) { _ in
        Rectangle().fill(palette.line).frame(height: 1).frame(height: hour, alignment: .top)
      }
    }
    .frame(maxWidth: .infinity)
    .contentShape(Rectangle())
  }

  private var nowLine: some View {
    HStack(spacing: 0) {
      Circle().fill(palette.link).frame(width: 8, height: 8)
      Rectangle().fill(palette.link).frame(height: 1.5)
    }
    .frame(height: 8)
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}

private struct FamBlock: View {
  enum Shape { case full, line, shelf }

  @Environment(\.famPalette) private var palette
  @Environment(\.famView) private var view
  @Environment(\.dynamicTypeSize) private var textSize
  @ScaledMetric(relativeTo: .body) private var unit: CGFloat = 1
  let entry: FamHourEntry
  let shape: Shape
  let isTight: Bool
  /// Too narrow for the time beside the title. The shelf has it below then, and a block of one line
  /// leaves it to the hours beside it.
  var isNarrow = false

  private var title: some View {
    let quiet = shape == .shelf && entry.isDone
    return Text(entry.title)
      .famText(isTight ? .small : .strong, quiet ? \.inkMuted : \.ink, weight: FamType.strong.weight)
      .strikethrough(quiet).multilineTextAlignment(.leading)
  }

  @ViewBuilder private var time: some View {
    if let time = entry.time, !isTight {
      Text(time).famText(.small, \.inkMuted).monospacedDigit().lineLimit(1).layoutPriority(1)
    }
  }

  @ViewBuilder private var words: some View {
    switch shape {
    case .full:
      VStack(alignment: .leading, spacing: 0) {
        title
        time
      }
      .padding(.top, 5).padding(.bottom, FamSpace.tight)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    case .line:
      HStack(spacing: 7) {
        title.lineLimit(1)
        if !isNarrow { time }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    case .shelf:
      let beside = isNarrow
        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(spacing: 7))
      HStack(spacing: isTight ? FamSpace.tight : 7) {
        if entry.isJob {
          Circle().fill(entry.isDone ? entry.colour.ink(palette) : .clear)
            .overlay { Circle().strokeBorder(entry.colour.ink(palette), lineWidth: 1.5) }
            .frame(width: isTight ? 10 : 13, height: isTight ? 10 : 13)
        }
        beside {
          title.frame(maxWidth: .infinity, alignment: .leading)
          time
        }
      }
      .padding(.vertical, FamSpace.tight)
      .frame(minHeight: 30 * unit)
    }
  }

  private var block: some View {
    let ink = entry.colour.ink(palette)
    let corner = RoundedRectangle(cornerRadius: FamRadius.block, style: .continuous)
    let hasRing = shape == .shelf && entry.isJob
    return words
      // A child's larger words would be broken in the middle in a narrow block.
      .dynamicTypeSize(isTight ? textSize.moved(by: -view.steps) : textSize)
      // A narrow block keeps its width for the words, so that none is broken in the middle.
      .padding(.leading, (hasRing ? 9 : 11) - (isTight ? 3 : 0)).padding(.trailing, isTight ? 3 : 6)
      .background(ink.opacity(palette.tint))
      .overlay(alignment: .leading) { if !hasRing { Rectangle().fill(ink).frame(width: 3.5) } }
      .background(palette.page)
      .clipShape(corner)
      .overlay {
        if entry.isMarked {
          corner.strokeBorder(palette.good, lineWidth: 2)
        } else if entry.isClash {
          corner.strokeBorder(palette.alert.opacity(0.6), lineWidth: 1)
        }
      }
      .opacity(entry.isOver ? 0.62 : 1)
      .contentShape(corner)
  }

  var body: some View {
    if let action = entry.action {
      Button(action: action) { block }
        .buttonStyle(.nessieFade)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel(entry.label)
        .accessibilityIdentifier("fam.block")
    } else {
      block.accessibilityElement(children: .ignore).accessibilityLabel(entry.label)
        .accessibilityIdentifier("fam.block")
    }
  }
}
