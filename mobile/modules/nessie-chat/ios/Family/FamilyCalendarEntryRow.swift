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
  /// Their colour, the same on every device.
  let colour: String

  /// Everybody in the family, in the roster's order.
  static func all(_ week: ChatValue) -> [FamilyFace] {
    let roster = FamilyWeek.roster(week)
    let colours = FamilyColour.byID(roster)
    return roster.map { person in
      let name = person["displayName"].text
      let own = person["self"].yes
      return FamilyFace(
        id: person["userId"].text, name: name,
        said: own ? familyText("calendar.people.you") : FamilyWeek.firstName(name), isSelf: own,
        colour: colours[person["userId"].text] ?? "")
    }
  }

  static func byID(_ people: [FamilyFace]) -> [String: FamilyFace] {
    Dictionary(people.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
  }
}

/// One entry in a day: the time, what it is, where, and who it is for. Something from a person's
/// own connected calendar says whose calendar that is; a busy block says only "Busy"; a dated
/// item from the family's lists shows whether it is done.
struct FamilyCalendarEntryRow: View {
  let entry: FamilyWeekEntry
  let faces: [String: FamilyFace]
  /// Just added: marked until the next press, so the eye finds it.
  var marked = false
  /// Nil for the ones nothing opens: a busy block, a dated to-do.
  let open: (() -> Void)?

  private var people: [FamilyFace] { entry.named.compactMap { faces[$0] } }

  private var title: String {
    if entry.isBusy { return familyText("calendar.busy") }
    let title = entry.title ?? ""
    return title.isEmpty ? familyText("calendar.untitled") : title
  }

  private var when: String {
    if entry.allDay { return familyText("calendar.allDay") }
    if entry.kind == .item || entry.start == entry.end { return FamilyDay.time(entry.start) }
    return familyText("calendar.timeRange", ["start": FamilyDay.time(entry.start), "end": FamilyDay.time(entry.end)])
  }

  private var owner: String {
    people.isEmpty ? familyText("calendar.wholeFamily") : familyList(people.map(\.said))
  }

  /// Whose calendar it lives on, for an entry that is read here and changed there.
  private var source: String? {
    guard entry.kind == .event, let person = people.first else { return nil }
    return person.isSelf
      ? familyText("calendar.source.yours") : familyText("calendar.source.theirs", ["name": person.said])
  }

  private var leading: NessieRowLeading {
    if entry.kind == .item {
      return .icon(entry.done ? .checkCircle : .checklist, tone: entry.done ? .success : .neutral)
    }
    if people.count == 1 { return .avatar(NessieAvatar(name: people[0].name, size: .sm)) }
    return .avatar(NessieAvatar(name: owner, icon: .users, size: .sm))
  }

  private var accessory: NessieRowAccessory {
    if marked { return .pill(familyText("calendar.entry.justAdded"), tone: .success) }
    if entry.clash { return .pill(familyText("calendar.clash"), tone: .warning) }
    return open == nil ? .none : .chevron
  }

  var body: some View {
    // The source line already names the owner of somebody's own calendar.
    FamilyColourMarked(entry.named.isEmpty ? [nil] : people.map(\.colour)) {
      NessieListRow(
        title, subtitle: familyDetails(when, entry.location, source ?? owner), leading: leading,
        accessory: accessory, subtitleLines: 2, action: open)
    }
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
