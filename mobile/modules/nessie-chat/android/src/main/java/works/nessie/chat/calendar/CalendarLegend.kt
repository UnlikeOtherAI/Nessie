package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import org.json.JSONObject
import works.nessie.ui.*

/** Out of office first, then time its owner marked free, then whether the reader may see what it is. */
internal fun calendarEventTone(event: JSONObject): NessieTone = when {
    event.optBoolean("away") -> NessieTone.Warning
    event.optBoolean("free") -> NessieTone.Neutral
    event.text("title").isBlank() -> NessieTone.Info
    else -> NessieTone.Accent
}

/**
 * What each colour in the day's rows means. The marks are the grid's own tones, so the two cannot differ.
 * The row of time everyone has free is drawn only while no single calendar is open. A month draws how full
 * a day is, not what is on it.
 */
@Composable
internal fun CalendarLegend(session: PageSession, showsFreeTime: Boolean, isMonth: Boolean = false) {
    val marks = buildList {
        add(NessieTone.Accent to if (isMonth) "legend.taken" else "legend.titled")
        if (!isMonth) {
            add(NessieTone.Info to "busy")
            add(NessieTone.Neutral to "legend.free")
        }
        add(NessieTone.Warning to "away")
        if (showsFreeTime) add(NessieTone.Success to "freeTime.title")
    }
    NessieSection(title = session.cal("legend.label")) {
        Column(
            Modifier.fillMaxWidth().padding(NessieSpace.s16),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        ) {
            for ((tone, key) in marks) {
                Row(
                    Modifier.semantics(mergeDescendants = true) {},
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    NessieDot(tone = tone)
                    NessieText(session.cal(key), role = NessieTextRole.Footnote)
                }
            }
            NessieText(session.cal("legend.shaded"), role = NessieTextRole.Footnote)
        }
    }
}
