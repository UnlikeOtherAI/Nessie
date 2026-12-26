package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextAlign

/** Something on a day: its name where a day has room for one, its tone where it has not. */
data class NessieDayMark(val label: String, val tone: NessieTone = NessieTone.Accent)

/**
 * A day of a [NessieDayGrid]: its number, what is on it, and the whole of it in words for a screen reader.
 * [isMuted] is for a day beside the ones asked about: the last of the month before.
 */
data class NessieDay(
    val label: String,
    val accessibilityLabel: String,
    val marks: List<NessieDayMark> = emptyList(),
    val isToday: Boolean = false,
    val isMuted: Boolean = false,
)

private const val MARKS_SHOWN = 3

/** What a day shows of what is on it, and how many more there are. */
internal fun shownDayMarks(marks: List<NessieDayMark>): Pair<List<NessieDayMark>, Int> =
    marks.take(MARKS_SHOWN) to (marks.size - MARKS_SHOWN).coerceAtLeast(0)

/**
 * Days in rows of a week, one of them chosen: a single week to step through, or a month to look over.
 * A narrow day says what is on it with dots, a wide one names it. [days] start on the first of
 * [weekdays], and are whole weeks.
 */
@Composable
fun NessieDayGrid(
    weekdays: List<String>,
    days: List<NessieDay>,
    selection: Int?,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val columns = weekdays.size.coerceAtLeast(1)
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val isNamed = maxWidth / columns >= NessieSize.dayNamed
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
            Row(Modifier.clearAndSetSemantics {}) {
                for (name in weekdays) {
                    NessieText(
                        name, Modifier.weight(1f), role = NessieTextRole.Caption, color = NessieColorRole.InkMuted,
                        maxLines = 1, textAlign = TextAlign.Center,
                    )
                }
            }
            for (first in days.indices step columns) {
                Row {
                    for (index in first until first + columns) {
                        val day = days.getOrNull(index)
                        if (day == null) {
                            Spacer(Modifier.weight(1f))
                        } else {
                            DayCell(day, index == selection, isNamed, Modifier.weight(1f)) { onSelect(index) }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DayCell(day: NessieDay, isSelected: Boolean, isNamed: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val palette = LocalNessiePalette.current
    val ink = when {
        isSelected -> palette.onAccent
        day.isToday -> palette.link
        day.isMuted -> palette.inkSubtle
        else -> palette.ink
    }
    Column(
        modifier
            .clip(RoundedCornerShape(NessieRadius.md))
            .selectable(
                selected = isSelected,
                interactionSource = remember { MutableInteractionSource() },
                indication = pressIndication(NessieFeedback.Highlight),
                role = Role.Button,
                onClick = onClick,
            )
            .heightIn(min = NessieSize.touchTarget)
            .padding(start = NessieSpace.s2, end = NessieSpace.s2, bottom = NessieSpace.s4),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s2),
    ) {
        Box(
            Modifier
                .sizeIn(minWidth = NessieSize.controlCompact, minHeight = NessieSize.controlCompact)
                .then(if (isSelected) Modifier.background(palette.accent, CircleShape) else Modifier)
                .clearAndSetSemantics { contentDescription = day.accessibilityLabel },
            contentAlignment = Alignment.Center,
        ) {
            NessieText(
                day.label, role = if (isSelected || day.isToday) NessieTextRole.BodyStrong else NessieTextRole.Body,
                tint = ink, maxLines = 1, tabularNumbers = true,
            )
        }
        DayMarks(day.marks, isNamed)
    }
}

/** The day itself is read out whole, so its marks are only drawn. */
@Composable
private fun DayMarks(marks: List<NessieDayMark>, isNamed: Boolean) {
    val palette = LocalNessiePalette.current
    val (shown, more) = shownDayMarks(marks)
    if (!isNamed) {
        Row(
            Modifier.heightIn(min = NessieSize.dot).clearAndSetSemantics {},
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s2),
        ) {
            for (mark in shown) NessieDot(tone = mark.tone)
        }
        return
    }
    Column(Modifier.fillMaxWidth().clearAndSetSemantics {}, Arrangement.spacedBy(NessieSpace.s2)) {
        for (mark in shown) {
            NessieText(
                mark.label,
                Modifier
                    .fillMaxWidth()
                    .background(palette.toneSoft(mark.tone), RoundedCornerShape(NessieRadius.xs))
                    .padding(horizontal = NessieSpace.s4),
                role = NessieTextRole.Caption, tint = palette.toneText(mark.tone), maxLines = 1,
            )
        }
        if (more > 0) {
            NessieText(
                "+$more", Modifier.padding(horizontal = NessieSpace.s4),
                role = NessieTextRole.Caption, color = NessieColorRole.InkMuted, maxLines = 1,
            )
        }
    }
}
