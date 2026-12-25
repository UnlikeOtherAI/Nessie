package works.nessie.chat

import android.icu.text.RelativeDateTimeFormatter
import android.icu.util.ULocale
import android.text.format.DateUtils
import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import works.nessie.ui.*
import java.text.DateFormat
import java.util.Calendar
import java.util.Date

/** The History sheet's content: each change as a sentence with its time, the row it names, Show
 * these rows for a change to many, and Restore while what it removed can still be put back. */
@Composable
internal fun TableHistoryList(
    session: PageSession,
    history: TableHistoryModel,
    detail: TableDetail,
    openRow: (String) -> Unit,
    showRows: (TableHistoryRows) -> Unit,
    /** A restore changed the table. */
    changed: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    LaunchedEffect(history) { history.load(detail) }
    history.note?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Info) } }
    history.problem?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
    if (history.loading) {
        NessieSpinner()
    } else if (history.entries.isEmpty() && history.problem == null) {
        NessiePageMargin {
            NessieText(session.tables("transfer.history.empty"), color = NessieColorRole.InkMuted)
        }
    }
    history.entries.forEach { entry ->
        val sentence = history.sentence(entry, detail)
        val target = sentence.rowId?.takeIf { history.rowExists(it) }
        NessieListRow(
            tableHistoryWords(session, sentence),
            subtitle = tableHistoryWhen(session, entry.happenedAt),
            accessory = if (target == null) null else NessieRowAccessory.Chevron,
            titleLines = 6,
            onClick = target?.let { id -> { openRow(id) } },
        )
        val restore = sentence.restore.takeIf { detail.access.canEdit }
        if (sentence.showRows != null || restore != null) {
            NessiePageMargin {
                NessieButtonRow {
                    sentence.showRows?.let { rows ->
                        NessieButton(
                            session.tables("transfer.history.showRows"), onClick = { showRows(rows) },
                            size = NessieButtonSize.Compact,
                        )
                    }
                    if (restore != null) {
                        NessieButton(
                            session.tables("transfer.history.restore"),
                            onClick = {
                                scope.launch {
                                    if (history.restore(detail, entry.seq, restore)) {
                                        changed()
                                        history.load(detail)
                                    }
                                }
                            },
                            size = NessieButtonSize.Compact,
                            isLoading = history.restoring == entry.seq,
                        )
                    }
                }
            }
        }
    }
    NessieLoadMore(history.paging, onClick = { scope.launch { history.more(detail) } })
}

private fun tableHistoryWords(session: PageSession, sentence: TableHistorySentence): String {
    val values = sentence.values.map { it.key to it.value as Any? }.toTypedArray()
    val count = sentence.count ?: return session.tablesWord("transfer.history.change.", sentence.key, *values)
    return session.tablesWordCount(
        "transfer.history.change.", sentence.key, count, *values, "formatted" to session.tableCount(count),
    )
}

/** "13:40" today, "yesterday", then the date. */
private fun tableHistoryWhen(session: PageSession, raw: String): String {
    val date = parseTime(raw) ?: return ""
    val locale = session.copy.locale
    if (DateUtils.isToday(date.time)) return DateFormat.getTimeInstance(DateFormat.SHORT, locale).format(date)
    if (DateUtils.isToday(date.time + DateUtils.DAY_IN_MILLIS)) {
        return RelativeDateTimeFormatter.getInstance(ULocale.forLocale(locale))
            .format(RelativeDateTimeFormatter.Direction.LAST, RelativeDateTimeFormatter.AbsoluteUnit.DAY)
    }
    fun year(of: Date) = Calendar.getInstance().apply { time = of }.get(Calendar.YEAR)
    return TableFormats.day(date, locale, year = year(date) != year(Date()))
}
