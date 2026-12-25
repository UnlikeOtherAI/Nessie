package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import java.util.Date
import works.nessie.ui.*

/**
 * Which seven days are on screen: seven earlier, seven later, or from any date, chosen with the
 * device's own picker, which is set to the first day shown. `start` is the first of the seven;
 * `moveBy` moves them by so many days and `jump` shows the seven days from a date.
 */
@Composable
internal fun FamilyWeekRange(session: PageSession, start: Date, moveBy: (Int) -> Unit, jump: (Date) -> Unit) {
    val locale = session.copy.locale
    val range = session.fam(
        "calendar.range", "start" to FamilyDay.dayAndMonth(start, locale),
        "end" to FamilyDay.dayAndMonth(FamilyDay.adding(6, start), locale),
    )
    NessiePageMargin {
        Row(
            Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NessieIconButton(NessieIconName.ChevronLeft, session.fam("calendar.earlier"), { moveBy(-7) })
            Box(Modifier.weight(1f)) { LocalDateTimeRow(session.copy, range, start, jump) }
            NessieIconButton(NessieIconName.ChevronRight, session.fam("calendar.later"), { moveBy(7) })
        }
    }
}

/**
 * Whose week the screen shows: everyone, or one person. One person's week keeps the whole family's
 * entries. The choice is never remembered, so the screen always opens on everyone and a forgotten
 * choice cannot make a busy week look free.
 */
@Composable
internal fun FamilyWhoseWeek(
    session: PageSession, people: List<FamilyFace>, chosen: String?, choose: (String?) -> Unit,
) {
    NessieChipStrip {
        FamilyWhoseChoice(session.fam("calendar.whose.everyone"), null, chosen == null) { choose(null) }
        people.forEach { person ->
            key(person.id) {
                FamilyWhoseChoice(person.said, person.colour, chosen == person.id) { choose(person.id) }
            }
        }
    }
}

@Composable
private fun FamilyWhoseChoice(said: String, colour: String?, selected: Boolean, choose: () -> Unit) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4), verticalAlignment = Alignment.CenterVertically,
    ) {
        FamilyColourDots(listOf(colour))
        NessieChip(said, isSelected = selected, onClick = choose)
    }
}
