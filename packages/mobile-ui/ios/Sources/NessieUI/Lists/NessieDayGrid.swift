import SwiftUI

/// Something on a day: its name where a day has room for one, its tone where it has not.
public struct NessieDayMark: Equatable {
  let label: String
  let tone: NessieTone
  public init(_ label: String, tone: NessieTone = .accent) {
    self.label = label
    self.tone = tone
  }
}

/// A day of a `NessieDayGrid`: its number, what is on it, and the whole of it in words for a screen reader.
public struct NessieDay {
  let label: String
  let accessibilityLabel: String
  let marks: [NessieDayMark]
  let isToday: Bool
  let isMuted: Bool

  /// `isMuted` is for a day beside the ones asked about: the last of the month before.
  public init(
    _ label: String, accessibilityLabel: String, marks: [NessieDayMark] = [], isToday: Bool = false,
    isMuted: Bool = false
  ) {
    self.label = label
    self.accessibilityLabel = accessibilityLabel
    self.marks = marks
    self.isToday = isToday
    self.isMuted = isMuted
  }
}

/// What a day shows of what is on it, and how many more there are.
func shownDayMarks(_ marks: [NessieDayMark]) -> (shown: [NessieDayMark], more: Int) {
  let most = NessieDayGrid.marksShown
  return (Array(marks.prefix(most)), max(0, marks.count - most))
}

/// Days in rows of a week, one of them chosen: a single week to step through, or a month to look over.
/// A narrow day says what is on it with dots, a wide one names it.
public struct NessieDayGrid: View {
  static let marksShown = 3

  private let weekdays: [String]
  private let days: [NessieDay]
  private let selection: Int?
  private let onSelect: (Int) -> Void
  @State private var width: CGFloat = 0
  @Environment(\.nessiePalette) private var palette

  /// `days` start on the first of `weekdays`, and are whole weeks.
  public init(weekdays: [String], days: [NessieDay], selection: Int?, onSelect: @escaping (Int) -> Void) {
    self.weekdays = weekdays
    self.days = days
    self.selection = selection
    self.onSelect = onSelect
  }

  private var columns: Int { max(weekdays.count, 1) }
  private var isNamed: Bool { width / CGFloat(columns) >= NessieSize.dayNamed }

  public var body: some View {
    VStack(spacing: NessieSpace.s4) {
      HStack(spacing: NessieSpace.s0) {
        ForEach(weekdays.indices, id: \.self) { index in
          Text(weekdays[index]).nessieText(.caption, .inkMuted).lineLimit(1).frame(maxWidth: .infinity)
        }
      }
      .accessibilityHidden(true)
      ForEach(Array(stride(from: 0, to: days.count, by: columns)), id: \.self) { first in
        HStack(alignment: .top, spacing: NessieSpace.s0) {
          ForEach(first..<first + columns, id: \.self) { index in
            if days.indices.contains(index) {
              cell(index)
            } else {
              Color.clear.frame(maxWidth: .infinity, maxHeight: 0)
            }
          }
        }
      }
    }
    .background {
      GeometryReader { geometry in
        Color.clear
          .onAppear { width = geometry.size.width }
          .onChange(of: geometry.size.width) { _, next in width = next }
      }
    }
  }

  private func cell(_ index: Int) -> some View {
    let day = days[index]
    let isSelected = index == selection
    return Button { onSelect(index) } label: {
      VStack(spacing: NessieSpace.s2) {
        Text(day.label)
          .nessieText(isSelected || day.isToday ? .bodyStrong : .body)
          .monospacedDigit()
          .foregroundStyle(ink(day, isSelected: isSelected))
          .frame(minWidth: NessieSize.controlCompact, minHeight: NessieSize.controlCompact)
          .background(isSelected ? palette.accent : Color.clear, in: Circle())
        marks(day)
      }
      .padding(.horizontal, NessieSpace.s2)
      .padding(.bottom, NessieSpace.s4)
      .frame(maxWidth: .infinity, minHeight: NessieSize.touchTarget, alignment: .top)
    }
    .buttonStyle(NessiePressableStyle(radius: NessieRadius.md))
    .accessibilityLabel(day.accessibilityLabel)
    .accessibilityAddTraits(isSelected ? .isSelected : [])
  }

  private func ink(_ day: NessieDay, isSelected: Bool) -> Color {
    if isSelected { return palette.onAccent }
    if day.isToday { return palette.link }
    return day.isMuted ? palette.inkSubtle : palette.ink
  }

  @ViewBuilder private func marks(_ day: NessieDay) -> some View {
    let (shown, more) = shownDayMarks(day.marks)
    if isNamed {
      VStack(alignment: .leading, spacing: NessieSpace.s2) {
        ForEach(shown.indices, id: \.self) { index in
          Text(shown[index].label).nessieText(.caption).lineLimit(1)
            .foregroundStyle(shown[index].tone.text(palette))
            .padding(.horizontal, NessieSpace.s4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(shown[index].tone.soft(palette), in: RoundedRectangle.nessie(NessieRadius.xs))
        }
        if more > 0 { Text("+" + String(more)).nessieText(.caption, .inkMuted).padding(.horizontal, NessieSpace.s4) }
      }
    } else {
      HStack(spacing: NessieSpace.s2) {
        ForEach(shown.indices, id: \.self) { NessieDot(shown[$0].tone) }
      }
      .frame(height: NessieSize.dot)
    }
  }
}
