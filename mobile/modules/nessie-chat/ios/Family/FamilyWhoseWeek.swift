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
      NessieChip(familyText("calendar.whose.everyone"), isSelected: chosen == nil) { choose(nil) }
      ForEach(people, id: \.id) { person in
        NessieChip(person.said, isSelected: chosen == person.id) { choose(person.id) }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(familyText("calendar.whose.label"))
  }
}
