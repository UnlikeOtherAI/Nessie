package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.window.Dialog
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

enum class NessieDateMode { Date, Time, DateTime }

private const val DAYS_IN_WEEK = 7
private const val LAST_HOUR = 23
private const val LAST_MINUTE = 59

/**
 * The days a month's grid shows, in weeks, with nulls before the first and after the last day.
 * `month` counts from 0; `weekStartsOn` is 0 for Sunday and 1 for Monday.
 */
fun nessieMonthGrid(year: Int, month: Int, weekStartsOn: Int): List<List<Int?>> {
    val first = Calendar.getInstance().apply {
        clear()
        set(year, month, 1)
    }
    val lead = (first.get(Calendar.DAY_OF_WEEK) - Calendar.SUNDAY - weekStartsOn + DAYS_IN_WEEK) % DAYS_IN_WEEK
    val days = first.getActualMaximum(Calendar.DAY_OF_MONTH)
    val cells = List<Int?>(lead) { null } + List(days) { it + 1 }
    val trail = (DAYS_IN_WEEK - cells.size % DAYS_IN_WEEK) % DAYS_IN_WEEK
    return (cells + List<Int?>(trail) { null }).chunked(DAYS_IN_WEEK)
}

private fun Date.changed(change: Calendar.() -> Unit): Date =
    Calendar.getInstance().also { it.time = this }.apply(change).time

private fun Date.part(field: Int): Int = Calendar.getInstance().also { it.time = this }.get(field)

private fun formatValue(value: Date, mode: NessieDateMode, locale: Locale): String {
    val date = DateFormat.getDateInstance(DateFormat.MEDIUM, locale).format(value)
    val time = DateFormat.getTimeInstance(DateFormat.SHORT, locale).format(value)
    return when (mode) {
        NessieDateMode.Date -> date
        NessieDateMode.Time -> time
        NessieDateMode.DateTime -> "$date, $time"
    }
}

/**
 * A date, a time, or both. The value is shown beside its label; pressing it opens a calendar.
 * `weekStartsOn` is 0 for Sunday and 1 for Monday. `hourLabel` and `minuteLabel` are spoken names
 * for the two time steppers.
 */
@Composable
fun NessieDateField(
    label: String,
    value: Date,
    onChange: (Date) -> Unit,
    modifier: Modifier = Modifier,
    mode: NessieDateMode = NessieDateMode.Date,
    min: Date? = null,
    max: Date? = null,
    locale: Locale = Locale.getDefault(),
    weekStartsOn: Int = 1,
    hourLabel: String? = null,
    minuteLabel: String? = null,
) {
    val palette = LocalNessiePalette.current
    var isOpen by remember { mutableStateOf(false) }
    val shownValue = formatValue(value, mode, locale)
    Row(
        modifier.fillMaxWidth().heightIn(min = NessieSize.rowMinHeight),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        NessieText(label, Modifier.weight(1f))
        NessiePressable(
            { isOpen = true },
            Modifier
                .semantics { stateDescription = shownValue }
                .background(palette.surfaceRaised, RoundedCornerShape(look.controlRadius))
                .heightIn(min = NessieSize.controlCompact)
                .padding(horizontal = NessieSpace.s12),
            feedback = NessieFeedback.Fade,
            label = label,
        ) {
            NessieText(shownValue, color = NessieColorRole.Link)
        }
    }
    if (isOpen) {
        NessieDateDialog(
            label, value,
            onChange = {
                isOpen = false
                onChange(it)
            },
            onClose = { isOpen = false },
            mode = mode, min = min, max = max, locale = locale, weekStartsOn = weekStartsOn,
            hourLabel = hourLabel, minuteLabel = minuteLabel,
        )
    }
}

/** The calendar a date field opens, for something else that asks for a day. */
@Composable
fun NessieDateDialog(
    label: String,
    value: Date,
    onChange: (Date) -> Unit,
    onClose: () -> Unit,
    mode: NessieDateMode = NessieDateMode.Date,
    min: Date? = null,
    max: Date? = null,
    locale: Locale = Locale.getDefault(),
    weekStartsOn: Int = 1,
    hourLabel: String? = null,
    minuteLabel: String? = null,
) {
    val palette = LocalNessiePalette.current
    var shown by remember { mutableStateOf(value) }
    val allowed = { date: Date -> (min == null || !date.before(min)) && (max == null || !date.after(max)) }
    val page = LocalDensity.current
    Dialog(onDismissRequest = onClose) {
        val shape = RoundedCornerShape(look.sheetRadius)
        PageText(page) {
            Column(
                Modifier
                    .nessieElevation(NessieElevation.Modal, shape)
                    .background(palette.surface, shape)
                    .padding(NessieSpace.s16),
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s12),
            ) {
                if (mode != NessieDateMode.Time) {
                    MonthPicker(shown, locale, weekStartsOn, allowed) { shown = it }
                }
                if (mode != NessieDateMode.Date) {
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8, Alignment.CenterHorizontally),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        NessieStepper(
                            hourLabel ?: label,
                            shown.part(Calendar.HOUR_OF_DAY),
                            { hour -> shown = shown.changed { set(Calendar.HOUR_OF_DAY, hour) } },
                            min = 0,
                            max = LAST_HOUR,
                        )
                        NessieText(":", role = NessieTextRole.BodyStrong)
                        NessieStepper(
                            minuteLabel ?: label,
                            shown.part(Calendar.MINUTE),
                            { minute -> shown = shown.changed { set(Calendar.MINUTE, minute) } },
                            min = 0,
                            max = LAST_MINUTE,
                        )
                    }
                }
                DialogButtons(
                    enabled = allowed(shown),
                    onCancel = onClose,
                    onDone = { onChange(shown) },
                )
            }
        }
    }
}

@Composable
private fun DialogButtons(enabled: Boolean, onCancel: () -> Unit, onDone: () -> Unit) {
    val strings = LocalNessieStrings.current
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8, Alignment.End),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        NessieButton(strings.cancel, onCancel, variant = NessieButtonVariant.Plain)
        NessieButton(strings.done, onDone, variant = NessieButtonVariant.Primary, enabled = enabled)
    }
}

@Composable
private fun MonthPicker(
    shown: Date,
    locale: Locale,
    weekStartsOn: Int,
    allowed: (Date) -> Boolean,
    onPick: (Date) -> Unit,
) {
    val palette = LocalNessiePalette.current
    val strings = LocalNessieStrings.current
    val monthTitle = remember(locale) { SimpleDateFormat("LLLL yyyy", locale) }
    val weekday = remember(locale) { SimpleDateFormat("EEEEE", locale) }
    val spoken = remember(locale) { DateFormat.getDateInstance(DateFormat.FULL, locale) }
    val step = { months: Int ->
        onPick(
            shown.changed {
                set(Calendar.DAY_OF_MONTH, 1)
                add(Calendar.MONTH, months)
            },
        )
    }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        NessieIconButton(NessieIconName.ChevronLeft, strings.previous, { step(-1) })
        NessieText(
            monthTitle.format(shown),
            Modifier.weight(1f),
            role = NessieTextRole.Heading,
            textAlign = TextAlign.Center,
        )
        NessieIconButton(NessieIconName.ChevronRight, strings.next, { step(1) })
    }
    Row(Modifier.fillMaxWidth()) {
        // 7 January 2024 is a Sunday, so day `7 + weekStartsOn` opens the week.
        repeat(DAYS_IN_WEEK) { index ->
            val day = Calendar.getInstance().apply {
                clear()
                set(2024, Calendar.JANUARY, DAYS_IN_WEEK + weekStartsOn + index)
            }
            NessieText(
                weekday.format(day.time),
                Modifier.weight(1f),
                role = NessieTextRole.Caption,
                color = NessieColorRole.InkSubtle,
                textAlign = TextAlign.Center,
            )
        }
    }
    val today = shown.part(Calendar.DAY_OF_MONTH)
    for (week in nessieMonthGrid(shown.part(Calendar.YEAR), shown.part(Calendar.MONTH), weekStartsOn)) {
        Row(Modifier.fillMaxWidth()) {
            for (day in week) {
                if (day == null) {
                    Spacer(Modifier.weight(1f))
                } else {
                    val date = shown.changed { set(Calendar.DAY_OF_MONTH, day) }
                    val selected = day == today
                    NessiePressable(
                        { onPick(date) },
                        Modifier.weight(1f),
                        feedback = NessieFeedback.Fade,
                        enabled = allowed(date),
                        label = spoken.format(date),
                        isSelected = selected,
                        contentAlignment = Alignment.Center,
                    ) {
                        Box(
                            Modifier
                                .size(NessieSize.controlCompact)
                                .background(if (selected) palette.accent else Color.Transparent, CircleShape),
                            contentAlignment = Alignment.Center,
                        ) {
                            NessieText(
                                day.toString(),
                                role = if (selected) NessieTextRole.LabelStrong else NessieTextRole.Label,
                                color = if (selected) NessieColorRole.OnAccent else NessieColorRole.Ink,
                            )
                        }
                    }
                }
            }
        }
    }
}
