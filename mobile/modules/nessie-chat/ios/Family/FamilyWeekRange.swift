import NessieUI
import SwiftUI

/// Which seven days are on screen: seven earlier, seven later, or from any date, chosen with the
/// device's own picker, which is set to the first day shown.
struct FamilyWeekRange: View {
  /// The first of the seven days.
  let start: Date
  /// Moves the seven days by so many days.
  let moveBy: (Int) -> Void
  /// Shows the seven days from a date.
  let jump: (Date) -> Void

  var body: some View {
    let range = familyText("calendar.range", [
      "start": FamilyDay.dayAndMonth(start), "end": FamilyDay.dayAndMonth(FamilyDay.adding(days: 6, to: start))
    ])
    HStack(spacing: NessieSpace.s8) {
      NessieIconButton(.chevronLeft, label: familyText("calendar.earlier")) { moveBy(-7) }
      NessieDateField(range, selection: Binding(get: { start }, set: jump), mode: .date)
        .accessibilityLabel(familyText("calendar.jumpFrom", ["range": range]))
      NessieIconButton(.chevronRight, label: familyText("calendar.later")) { moveBy(7) }
    }
    .nessiePageMargin()
  }
}
