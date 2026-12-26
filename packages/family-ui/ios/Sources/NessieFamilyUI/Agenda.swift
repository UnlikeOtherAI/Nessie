import NessieUI
import SwiftUI

/// An entry as a row: when, a stripe in the person's colour, what, and who.
public struct FamEntry: View {
  @Environment(\.famPalette) private var palette
  @Environment(\.famHasLongTimes) private var longTimes
  @ScaledMetric(relativeTo: .body) private var unit: CGFloat = 1
  private let title: String
  private let start: String
  private let end: String?
  private let place: String?
  private let colour: FamPersonColour
  private let people: [FamPerson]
  private let label: String
  private let soon: String?
  private let clash: String?
  private let isOver: Bool
  private let isDone: Bool
  private let action: (() -> Void)?

  /// `label` is everything the row says, for VoiceOver. `soon` is "in 20 min", on the next one.
  /// `clash` is what it stands against, in words.
  public init(
    _ title: String, start: String, end: String? = nil, place: String? = nil, colour: FamPersonColour,
    people: [FamPerson], label: String, soon: String? = nil, clash: String? = nil, isOver: Bool = false,
    isDone: Bool = false, action: (() -> Void)? = nil
  ) {
    self.title = title
    self.start = start
    self.end = end
    self.place = place
    self.colour = colour
    self.people = people
    self.label = label
    self.soon = soon
    self.clash = clash
    self.isOver = isOver
    self.isDone = isDone
    self.action = action
  }

  private var name: some View {
    let quiet = isOver || isDone
    return ViewThatFits(in: .horizontal) {
      HStack(alignment: .firstTextBaseline, spacing: FamSpace.small) {
        what(quiet)
        if let soon { Text(soon).famText(.note, \.link, weight: .medium) }
      }
      VStack(alignment: .leading, spacing: 0) {
        what(quiet)
        if let soon { Text(soon).famText(.note, \.link, weight: .medium) }
      }
    }
  }

  private func what(_ quiet: Bool) -> some View {
    Text(title).famText(.item, quiet ? \.inkMuted : \.ink, weight: quiet ? .regular : nil)
      .strikethrough(isDone, color: palette.inkMuted).multilineTextAlignment(.leading)
  }

  private var row: some View {
    HStack(spacing: 14) {
      VStack(alignment: .leading, spacing: 0) {
        Text(start).famText(.time, isOver ? \.inkMuted : \.ink, weight: isOver ? .regular : nil)
        if let end { Text(end).famText(.note, \.inkMuted) }
      }
      .monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
      .frame(width: (longTimes ? FamSize.timeLong : FamSize.time) * unit, alignment: .topLeading)
      .frame(maxHeight: .infinity, alignment: .top)
      RoundedRectangle(cornerRadius: 1.5).fill(colour.ink(palette)).opacity(isOver ? 0.45 : 1)
        .frame(width: FamSize.stripe).frame(maxHeight: .infinity)
      VStack(alignment: .leading, spacing: FamSpace.hair) {
        name
        if let place, !place.isEmpty {
          Text(place).famText(.note, \.inkMuted).multilineTextAlignment(.leading)
        }
        if let clash {
          HStack(spacing: 5) {
            NessieIcon(.warning, size: .sm)
            Text(clash).famText(.note, weight: .medium).multilineTextAlignment(.leading)
          }
          .foregroundStyle(palette.alert)
        }
      }
      .frame(maxWidth: .infinity, minHeight: 28 * unit, alignment: .leading)
      FamPeople(people)
    }
    .fixedSize(horizontal: false, vertical: true)
    .padding(.vertical, FamSpace.small)
    .frame(minHeight: 44)
    .contentShape(Rectangle())
  }

  @ViewBuilder public var body: some View {
    if let action {
      Button(action: action) { row }
        .buttonStyle(FamPressStyle(spread: FamSpace.small))
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel(label)
    } else {
      row.accessibilityElement(children: .ignore).accessibilityLabel(label)
    }
  }
}

/// A day of the strip.
public struct FamDay: Identifiable, Equatable {
  public let id: String
  /// "Thu".
  public let name: String
  /// "24".
  public let date: String
  /// The whole day, spoken.
  public let label: String
  public let isToday: Bool
  /// Who has something that day.
  public let colours: [FamPersonColour]

  public init(
    id: String, name: String, date: String, label: String, isToday: Bool, colours: [FamPersonColour]
  ) {
    self.id = id
    self.name = name
    self.date = date
    self.label = label
    self.isToday = isToday
    self.colours = colours
  }
}

/// Seven days to choose from.
public struct FamDayStrip: View {
  @Environment(\.famPalette) private var palette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @ScaledMetric(relativeTo: .body) private var unit: CGFloat = 1
  private let days: [FamDay]
  private let chosen: String
  private let choose: (String) -> Void

  public init(_ days: [FamDay], chosen: String, choose: @escaping (String) -> Void) {
    self.days = days
    self.chosen = chosen
    self.choose = choose
  }

  private func day(_ day: FamDay) -> some View {
    let isChosen = day.id == chosen
    let side = min(38 * unit, 46)
    let ink = isChosen ? palette.onInk : day.isToday ? palette.link : palette.ink
    return Button { choose(day.id) } label: {
      VStack(spacing: FamSpace.tight) {
        Text(day.name).famText(.small, \.inkMuted).lineLimit(1).minimumScaleFactor(0.7)
        Text(day.date).famText(.body, weight: isChosen || day.isToday ? .semibold : .medium).monospacedDigit()
          .lineLimit(1).minimumScaleFactor(0.7)
          .foregroundStyle(ink)
          .frame(width: side, height: side)
          .background(isChosen ? palette.ink : .clear, in: Circle())
        HStack(spacing: 3) {
          ForEach(Array(day.colours.prefix(4).enumerated()), id: \.offset) { _, colour in
            Circle().fill(colour.ink(palette)).frame(width: 5, height: 5)
          }
        }
        .frame(height: 5)
      }
      .frame(maxWidth: .infinity)
      .padding(.vertical, FamSpace.tight)
      .contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(day.label)
    .accessibilityAddTraits(isChosen ? [.isButton, .isSelected] : .isButton)
    .accessibilityIdentifier("fam.day." + day.id)
  }

  public var body: some View {
    HStack(spacing: 0) { ForEach(days) { day($0) } }
      .animation(reduceMotion ? nil : .easeOut(duration: FamMotion.select), value: chosen)
      .accessibilityElement(children: .contain)
  }
}

public struct FamChip: Identifiable, Equatable {
  public let id: String
  public let title: String
  public let colour: FamPersonColour?

  public init(id: String, _ title: String, colour: FamPersonColour? = nil) {
    self.id = id
    self.title = title
    self.colour = colour
  }
}

/// One of several, in a row that scrolls sideways: whose week.
public struct FamChoiceChips: View {
  @Environment(\.famPalette) private var palette
  @Environment(\.famView) private var view
  @ScaledMetric(relativeTo: .body) private var unit: CGFloat = 1
  private let chips: [FamChip]
  private let chosen: String
  private let margin: CGFloat
  private let choose: (String) -> Void

  /// `margin` is the page's own, which the row scrolls through.
  public init(_ chips: [FamChip], chosen: String, margin: CGFloat = 0, choose: @escaping (String) -> Void) {
    self.chips = chips
    self.chosen = chosen
    self.margin = margin
    self.choose = choose
  }

  private func chip(_ chip: FamChip) -> some View {
    let isChosen = chip.id == chosen
    let height = 34 * unit
    return Button { choose(chip.id) } label: {
      HStack(spacing: 7) {
        if let colour = chip.colour { Circle().fill(colour.ink(palette)).frame(width: 8, height: 8) }
        Text(chip.title).famText(.note, isChosen ? \.onInk : \.ink, weight: .medium).lineLimit(1)
      }
      .padding(.horizontal, 13)
      .frame(minHeight: height)
      .background(isChosen ? palette.ink : .clear, in: Capsule())
      .overlay { if !isChosen { Capsule().strokeBorder(palette.line, lineWidth: 1) } }
      .frame(minHeight: max(height, view.press))
      .contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
    .accessibilityAddTraits(isChosen ? .isSelected : [])
  }

  public var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: FamSpace.small) { ForEach(chips) { chip($0) } }.padding(.horizontal, margin)
    }
    .accessibilityElement(children: .contain)
  }
}

/// The dates on screen. A press opens the device's own month to go further.
public struct FamDateJump: View {
  @Environment(\.famPalette) private var palette
  @Environment(\.famView) private var view
  @State private var isOpen = false
  private let title: String
  private let label: String
  private let date: Date
  private let jump: (Date) -> Void

  public init(_ title: String, label: String, date: Date, jump: @escaping (Date) -> Void) {
    self.title = title
    self.label = label
    self.date = date
    self.jump = jump
  }

  public var body: some View {
    Button { isOpen = true } label: {
      HStack(spacing: 6) {
        Text(title).famText(.section, \.ink, weight: .medium).lineLimit(1).minimumScaleFactor(0.8)
        NessieIcon(.chevronDown, size: .sm).foregroundStyle(palette.inkMuted)
      }
      .frame(minHeight: view.press)
      .contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
    .accessibilityLabel(label)
    .popover(isPresented: $isOpen) {
      DatePicker(label, selection: Binding(get: { date }, set: { chosen in
        isOpen = false
        jump(chosen)
      }), displayedComponents: .date)
      .datePickerStyle(.graphical)
      .labelsHidden()
      .tint(palette.action)
      .padding(FamSpace.inner)
      .frame(width: 330)
      .background { palette.sheet.ignoresSafeArea() }
      .environment(\.colorScheme, palette.isDark ? .dark : .light)
      .presentationCompactAdaptation(.popover)
    }
  }
}
