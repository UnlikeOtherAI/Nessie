import NessieUI
import SwiftUI

/// The seven days as one list: Today and Tomorrow always with a heading, every later day that
/// has something, and each run of empty later days as one line whose days can be pressed to add
/// to. A clash is said in words above the entries it concerns. An iPad lays the days side by side.
struct FamilyWeekAgenda: View {
  let groups: [FamilyDayGroup]
  let faces: [String: FamilyFace]
  /// Only this person's clashes, when the screen shows one person's week.
  let who: String?
  /// A child's screen: the reader is spoken to as a child is.
  let child: Bool
  let today: Date
  /// The entry just added, drawn marked.
  let marked: String?
  let wide: Bool
  let add: (Date) -> Void
  let open: (FamilyWeekEntry) -> Void

  /// As many columns of days as fit: two on an iPad held upright, three or more turned.
  private var columns: [GridItem] {
    [GridItem(.adaptive(minimum: NessieSize.readableWidth / 2), spacing: NessieSpace.s0, alignment: .top)]
  }

  var body: some View {
    if wide {
      LazyVGrid(columns: columns, alignment: .leading, spacing: NessieSpace.s16) {
        ForEach(groups) { block($0).id($0.id) }
      }
    } else {
      ForEach(groups) { block($0).id($0.id) }
    }
  }

  @ViewBuilder private func block(_ group: FamilyDayGroup) -> some View {
    switch group {
    case .day(let day): daySection(day)
    case .quiet(let days): quiet(days)
    }
  }

  private func heading(_ day: FamilyWeekDay) -> String {
    let date = FamilyDay.longDay(day.date)
    let when: String
    if day.date == today {
      when = familyText("calendar.today")
    } else if day.date == FamilyDay.adding(days: 1, to: today) {
      when = familyText("calendar.tomorrow")
    } else {
      return date
    }
    return familyText("calendar.dayHeading", ["when": when, "date": date])
  }

  private func daySection(_ day: FamilyWeekDay) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSectionHeader(heading(day)) {
        NessieIconButton(
          .plus, label: familyText("calendar.addTo", ["day": FamilyDay.longDay(day.date)]), variant: .tinted,
          size: .compact
        ) { add(day.date) }
      }
      if !day.entries.isEmpty { whoLine(day) }
      ForEach(clashLines(day), id: \.self) { line in
        NessieNotice(line, tone: .warning).nessiePageMargin()
      }
      NessieSection {
        if day.entries.isEmpty {
          NessieRowLayout {
            EmptyView()
          } content: {
            Text(familyText("calendar.nothingOn")).nessieText(.body, .inkMuted)
          } trailing: {
            EmptyView()
          }
        } else {
          ForEach(day.entries) { entry in
            FamilyCalendarEntryRow(
              entry: entry, faces: faces, marked: entry.id == marked, open: entry.opens ? { open(entry) } : nil)
          }
        }
      }
    }
  }

  /// Who has something on the day, each by their colour and name, four at most and then "+".
  private func whoLine(_ day: FamilyWeekDay) -> some View {
    var seen: [String?] = []
    for entry in day.entries {
      for person in entry.named.isEmpty ? [nil] : entry.named.map(Optional.some) where !seen.contains(person) {
        seen.append(person)
      }
    }
    let shown = seen.filter { $0.map { faces[$0] != nil } ?? true }
    return NessieChipStrip {
      ForEach(Array(shown.prefix(4).enumerated()), id: \.offset) { _, id in
        let person = id.flatMap { faces[$0] }
        HStack(spacing: NessieSpace.s4) {
          FamilyColourDots(colours: [person?.colour])
          Text(person?.said ?? familyText("calendar.entry.everyone")).nessieText(.footnote, .inkMuted)
        }
        .accessibilityElement(children: .combine)
      }
      if shown.count > 4 { Text("+").nessieText(.footnote, .inkMuted) }
    }
  }

  /// Later days with nothing on, in one line; pressing a day adds to it.
  private func quiet(_ days: [FamilyWeekDay]) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSectionHeader(familyText("calendar.quiet.label"))
      NessieChipStrip {
        ForEach(days) { day in
          NessieChip(FamilyDay.weekdayAndDay(day.date), icon: .plus) { add(day.date) }
            .accessibilityLabel(familyText("calendar.addTo", ["day": FamilyDay.longDay(day.date)]))
        }
      }
    }
  }

  // MARK: - Clashes

  /// What an entry is called in a sentence; nil for a busy block, whose owner shows the family
  /// only that they are busy.
  private func said(_ entry: FamilyWeekEntry) -> String? {
    guard !entry.isBusy else { return nil }
    let title = entry.title ?? ""
    return title.isEmpty ? familyText("calendar.untitled") : title
  }

  private func line(_ clash: FamilyClash) -> String? {
    let first = said(clash.first)
    let second = said(clash.second)
    guard first != nil || second != nil else { return nil }
    let person = faces[clash.userID]
    let you = person?.isSelf ?? false
    var values = ["start": FamilyDay.time(clash.start), "end": FamilyDay.time(clash.end)]
    if !you { values["name"] = FamilyWeek.firstName(person?.name ?? "") }
    if let first, let second {
      values["first"] = first
      values["second"] = second
      let own = child ? "calendar.clashLineYouChild" : "calendar.clashLineYou"
      return familyText(you ? own : "calendar.clashLine", values)
    }
    values["title"] = first ?? second ?? ""
    let own = child ? "calendar.clashBusyYouChild" : "calendar.clashBusyYou"
    return familyText(you ? own : "calendar.clashBusy", values)
  }

  /// Each clash of the day once, in the words a person would use, earliest first.
  private func clashLines(_ day: FamilyWeekDay) -> [String] {
    var lines: [String] = []
    for clash in FamilyWeek.clashes(day.entries) where who == nil || clash.userID == who {
      if let line = line(clash), !lines.contains(line) { lines.append(line) }
    }
    return lines
  }
}
