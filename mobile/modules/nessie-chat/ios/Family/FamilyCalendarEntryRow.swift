import NessieFamilyUI
import NessieUI
import SwiftUI

/// A person of the family as the calendar says them.
struct FamilyFace: Equatable {
  let id: String
  /// The whole name, which decides the avatar.
  let name: String
  /// "You" for the reader, the first name for anybody else.
  let said: String
  let isSelf: Bool
  let colour: FamPersonColour

  var person: FamPerson { FamPerson(id: id, name: name, colour: colour) }

  /// Everybody in the family, in the roster's order.
  static func all(_ week: ChatValue) -> [FamilyFace] {
    let roster = FamilyWeek.roster(week)
    let colours = FamilyColours.of(roster)
    return roster.map { person in
      let name = person["displayName"].text
      let own = person["self"].yes
      return FamilyFace(
        id: person["userId"].text, name: name,
        said: own ? familyText("calendar.people.you") : FamilyWeek.firstName(name), isSelf: own,
        colour: colours[person["userId"].text] ?? .family)
    }
  }

  static func byID(_ people: [FamilyFace]) -> [String: FamilyFace] {
    Dictionary(people.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
  }
}

/// One entry as a row of an agenda: when, in whose colour, what, where, and who it is for.
struct FamilyCalendarEntryRow: View {
  let entry: FamilyWeekEntry
  let faces: [String: FamilyFace]
  let now: Date
  /// "in 20 min", on the next one.
  var soon: String?
  /// What it stands against, in words.
  var clash: String?
  let open: (() -> Void)?

  var body: some View {
    let words = FamilyEntryWords(entry, faces: faces)
    FamEntry(
      words.title, start: words.start, end: words.end, place: entry.location, colour: words.colour,
      people: words.people, label: [words.label, soon].compactMap { $0 }.joined(separator: ", "), soon: soon,
      clash: clash, isOver: !entry.allDay && entry.kind != .item && entry.end <= now, isDone: entry.done,
      action: open)
  }
}

/// Something on a person's own connected calendar, opened: what, when, where and whose. It is
/// read here and changed where it lives, so the sheet says whose calendar that is and no more.
struct FamilyEventFactsSheet: View {
  let entry: FamilyWeekEntry
  let owner: String?
  let onClose: () -> Void

  private var when: String {
    let day = FamilyDay.longDay(entry.start)
    guard !entry.allDay else { return familyText("calendar.facts.allDay", ["day": day]) }
    return familyText("calendar.facts.timed", [
      "day": day, "start": FamilyDay.time(entry.start), "end": FamilyDay.time(entry.end)
    ])
  }

  var body: some View {
    let title = entry.title ?? ""
    NessieSheetScaffold(title.isEmpty ? familyText("calendar.untitled") : title, onClose: onClose) {
      NessieSection(
        footer: owner.map { familyText("calendar.facts.lives", ["name": $0]) }
          ?? familyText("calendar.facts.livesElsewhere")
      ) {
        NessieValueRow(familyText("calendar.facts.when"), value: when)
        if !entry.location.isEmpty {
          NessieValueRow(familyText("calendar.entry.where"), value: entry.location)
        }
      }
    }
    .presentationDetents([.medium, .large])
  }
}
