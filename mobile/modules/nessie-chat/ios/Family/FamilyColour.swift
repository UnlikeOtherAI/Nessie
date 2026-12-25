import NessieUI
import SwiftUI

/// A person's colour (`personColours`, admin/src/components/features/team-calendar/days.ts): the one
/// they chose, or else blue, pink, green and sun in turn, skipping chosen ones while any are left.
/// The calendar gives them in the order of user ids, lists with the reader first, and the family's
/// people screens in the roster's order, as the web does.
enum FamilyColour {
  private static let rotation = ["blue", "pink", "green", "sun"]

  /// `chosen` is empty for a person who chose none. The turn follows the order given.
  static func inTurn(_ people: [(id: String, chosen: String)]) -> [String: String] {
    let taken = Set(people.map(\.chosen))
    let free = rotation.filter { !taken.contains($0) }
    let turn = free.isEmpty ? rotation : free
    var next = 0
    var colours: [String: String] = [:]
    for person in people {
      if person.chosen.isEmpty {
        colours[person.id] = turn[next % turn.count]
        next += 1
      } else {
        colours[person.id] = person.chosen
      }
    }
    return colours
  }

  /// The calendar's: a person has the same colour on every device (`familyPeopleOf`).
  static func byID(_ roster: [ChatValue]) -> [String: String] {
    inTurn(roster.map { (id: $0["userId"].text, chosen: $0["colour"].text) }.sorted { $0.id < $1.id })
  }

  /// Parents', People's and Home's: the roster's order, with the colour each chose from
  /// `GET /api/v1/tasks/assignees` (`useFamilyMembers`). Keyed by `rosterKey`.
  static func ofRoster(_ rows: [ChatValue], assignees: [ChatValue]) -> [String: String] {
    let chosen = Dictionary(assignees.map { ($0.id, $0["colour"].text) }, uniquingKeysWith: { first, _ in first })
    return inTurn(rows.map { (id: rosterKey($0), chosen: chosen[$0["userId"].text] ?? "") })
  }

  /// One roster row's stable key: the sign-in provider's subject, the local id otherwise.
  static func rosterKey(_ row: ChatValue) -> String {
    let subject = row["uoaSub"].text
    if !subject.isEmpty { return subject }
    let userID = row["userId"].text
    return userID.isEmpty ? row["email"].text : userID
  }

  /// A person's own colour in the design system; nil is nobody's in particular, the whole family's.
  static func person(_ colour: String?) -> NessiePersonTone? { colour.flatMap(NessiePersonTone.init(rawValue:)) }
}

/// A dot for each person, one under another; nil is the whole family's. With no colours it only
/// keeps the room, so rows with and without a person line up. The name always stands beside it, so
/// the dots say nothing to a screen reader.
struct FamilyColourDots: View {
  let colours: [String?]

  var body: some View {
    VStack(spacing: NessieSpace.s4) {
      ForEach(Array(colours.prefix(4).enumerated()), id: \.offset) { _, colour in
        if let person = FamilyColour.person(colour) {
          NessieDot(person: person)
        } else {
          NessieDot(.neutral)
        }
      }
    }
    .frame(minWidth: NessieSize.dot)
    .accessibilityHidden(true)
  }
}

/// A row that names a person, with their colour beside it.
struct FamilyColourMarked<Row: View>: View {
  private let colours: [String?]
  private let row: Row

  init(_ colours: [String?], @ViewBuilder row: () -> Row) {
    self.colours = colours
    self.row = row()
  }

  var body: some View {
    HStack(spacing: NessieSpace.s0) {
      FamilyColourDots(colours: colours).padding(.leading, NessieSpace.s8)
      row.frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}
