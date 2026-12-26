import NessieFamilyUI
import NessieUI
import SwiftUI

/// Whose week the screen shows: everyone, or one person, with a dot in their colour. One person's
/// week keeps the whole family's entries. The choice is never remembered, so the screen always
/// opens on everyone and a forgotten choice cannot make a busy week look free.
struct FamilyWhoseWeek: View {
  @Environment(\.nessieLook) private var look
  let people: [FamilyFace]
  let chosen: String?
  let choose: (String?) -> Void

  private static let everyone = "everyone"

  var body: some View {
    FamChoiceChips(
      [FamChip(id: Self.everyone, familyText("calendar.whose.everyone"))]
        + people.map { FamChip(id: $0.id, $0.said, colour: $0.colour) },
      chosen: chosen ?? Self.everyone, margin: look.margin
    ) { choose($0 == Self.everyone ? nil : $0) }
    .accessibilityLabel(familyText("calendar.whose.label"))
  }
}
