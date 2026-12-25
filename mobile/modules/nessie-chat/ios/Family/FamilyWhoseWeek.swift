import NessieUI
import SwiftUI

/// Whose week the screen shows: everyone, or one person. One person's week keeps the whole
/// family's entries. The choice is never remembered, so the screen always opens on everyone and a
/// forgotten choice cannot make a busy week look free.
struct FamilyWhoseWeek: View {
  let people: [FamilyFace]
  let chosen: String?
  let choose: (String?) -> Void

  var body: some View {
    NessieChipStrip {
      choice(familyText("calendar.whose.everyone"), colour: nil, id: nil)
      ForEach(people, id: \.id) { person in
        choice(person.said, colour: person.colour, id: person.id)
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(familyText("calendar.whose.label"))
  }

  private func choice(_ said: String, colour: String?, id: String?) -> some View {
    HStack(spacing: NessieSpace.s4) {
      FamilyColourDots(colours: [colour])
      NessieChip(said, isSelected: chosen == id) { choose(id) }
    }
  }
}
