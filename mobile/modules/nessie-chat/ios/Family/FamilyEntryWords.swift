import Foundation
import NessieFamilyUI

/// What a calendar entry says, wherever it is drawn: its times, its title, and the whole of it as
/// one line for VoiceOver (`admin/src/family/calendar/useEntryWords.ts`). An entry from somebody's
/// own connected calendar says whose it is, and a busy block only "Busy".
struct FamilyEntryWords {
  let start: String
  let end: String?
  let title: String
  let label: String
  let faces: [FamilyFace]

  var when: String {
    end.map { familyText("calendar.timeRange", ["start": start, "end": $0]) } ?? start
  }

  /// An entry is drawn in its person's colour; one for several people or everyone in the family's.
  var colour: FamPersonColour { faces.count == 1 ? faces[0].colour : .family }

  /// The people it is for, or the family as one when it is everyone's.
  var people: [FamPerson] { faces.isEmpty ? [.wholeFamily] : faces.map(\.person) }

  init(_ entry: FamilyWeekEntry, faces known: [String: FamilyFace], marked: Bool = false) {
    let moment = entry.kind == .item || entry.start == entry.end
    let start = entry.allDay ? familyText("calendar.allDay") : FamilyDay.time(entry.start)
    let end = entry.allDay || moment ? nil : FamilyDay.time(entry.end)
    let title = Self.said(entry) ?? familyText("calendar.busy")
    let faces = entry.named.compactMap { known[$0] }
    let owner = faces.isEmpty ? familyText("calendar.wholeFamily") : familyList(faces.map(\.said))
    var source: String?
    if entry.kind == .event, let person = faces.first {
      source = person.isSelf
        ? familyText("calendar.source.yours") : familyText("calendar.source.theirs", ["name": person.said])
    }
    let state = entry.kind != .item ? nil : familyText(entry.done ? "calendar.item.done" : "calendar.item.toDo")
    let when = end.map { familyText("calendar.timeRange", ["start": start, "end": $0]) } ?? start
    self.start = start
    self.end = end
    self.title = title
    self.faces = faces
    label = [
      marked ? familyText("calendar.entry.justAdded") : nil, when, title, entry.location, owner, source, state,
      entry.clash ? familyText("calendar.clash") : nil
    ].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
  }

  /// What an entry is called in a sentence; nil for a busy block, whose owner shows the family
  /// only that they are busy.
  static func said(_ entry: FamilyWeekEntry) -> String? {
    guard !entry.isBusy else { return nil }
    let title = entry.title ?? ""
    return title.isEmpty ? familyText("calendar.untitled") : title
  }
}

/// Two things at once for one person, in the words a person would use
/// (`admin/src/family/calendar/clash-words.ts`).
enum FamilyClashWords {
  private static func line(_ clash: FamilyClash, faces: [String: FamilyFace], child: Bool) -> String? {
    let first = FamilyEntryWords.said(clash.first)
    let second = FamilyEntryWords.said(clash.second)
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

  /// Each clash once, earliest first; of one person's when `who` is given.
  static func sentences(
    _ entries: [FamilyWeekEntry], who: String?, faces: [String: FamilyFace], child: Bool
  ) -> [String] {
    var lines: [String] = []
    for clash in FamilyWeek.clashes(entries) where who == nil || clash.userID == who {
      if let line = line(clash, faces: faces, child: child), !lines.contains(line) { lines.append(line) }
    }
    return lines
  }

  /// "Overlaps Football", for the row of an entry that clashes.
  static func against(_ entry: FamilyWeekEntry, _ entries: [FamilyWeekEntry]) -> String? {
    guard entry.clash else { return nil }
    let clash = FamilyWeek.clashes(entries).first { $0.first.id == entry.id || $0.second.id == entry.id }
    let other = clash.flatMap { FamilyEntryWords.said($0.first.id == entry.id ? $0.second : $0.first) }
    return other.map { familyText("calendar.overlaps", ["title": $0]) } ?? familyText("calendar.clash")
  }
}

extension FamPerson {
  /// The family as one, on what is everybody's.
  static var wholeFamily: FamPerson {
    FamPerson(id: "family", name: familyText("calendar.wholeFamily"), colour: .family, isFamily: true)
  }
}
