package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import works.nessie.ui.*
import kotlin.math.abs

// Number card, status and table: the widgets that are words rather than marks.

/** How many rows a card shows before the rest are asked for. */
internal const val DASHBOARD_ROW_PREVIEW = 8

@Composable
internal fun DashboardStatBody(
    session: PageSession, definition: DashboardDefinition, dataset: DashboardDataset, keys: DashboardBinding.Stat,
) {
    val row = dataset.rows.lastOrNull()
    val value = row?.dashboardNumber(keys.value)
    val previous = keys.compareTo?.let { row?.dashboardNumber(it) }
    val delta = if (value != null && previous != null && previous != 0.0) (value - previous) / abs(previous) else null
    val tone = when {
        delta == null -> NessieTone.Neutral
        if (keys.higherIsBetter) delta >= 0 else delta <= 0 -> NessieTone.Success
        else -> NessieTone.Danger
    }
    val change = delta?.let {
        val words = "change" to session.dashboardNumberText(abs(it), DashboardNumberFormat("percent", 1))
        if (it >= 0) session.dashboards("change_up", words) else session.dashboards("change_down", words)
    }
    val caption = listOfNotNull(change, definition.presentation.detail).joinToString(" · ")
    NessieStatTile(
        label = dataset.column(keys.value)?.label ?: keys.value,
        value = value?.let { session.dashboardNumberText(it, definition.format) } ?: "—",
        caption = caption.ifEmpty { null },
        tone = tone,
    )
    val trend = keys.spark?.let { key -> dataset.rows.mapNotNull { it.dashboardNumber(key) } }.orEmpty()
    if (trend.size > 1) {
        val label = session.dashboards("stat_trend")
        // The ends are written out, so the shape reads without a list.
        val ends = listOf(trend.first(), trend.last()).map { session.dashboardNumberText(it, definition.format) }
        NessieSparkline(
            "$label: ${ends[0]} → ${ends[1]}", trend, tone = dashboardMarkTone(definition.presentation.tone),
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            ends.forEach { DashboardNote(it) }
        }
    }
}

@Composable
internal fun DashboardStatusBody(session: PageSession, dataset: DashboardDataset, binding: DashboardBinding.Status) {
    val row = dataset.rows.lastOrNull()
    // The author's declared vocabulary: a lookup, never a guess at what a value means.
    val mapped = dashboardPlain(row?.opt(binding.state))?.let { binding.stateMap[it] }
    when (mapped) {
        "ok" -> NessiePill(session.dashboards("status_ok"), tone = NessieTone.Success)
        "warning" -> NessiePill(session.dashboards("status_warning"), tone = NessieTone.Warning)
        "failing" -> NessiePill(session.dashboards("status_failing"), tone = NessieTone.Danger)
        else -> NessiePill(session.dashboards("status_unknown"))
    }
    val since = binding.since?.let { row?.opt(it) }
    if (since != null && dashboardPlain(since) != null) {
        DashboardNote(session.dashboards("since") + " " + session.dashboardCellText(since, type = "datetime"))
    }
}

/** A readable list: the first few entries, the rest on request. */
@Composable
internal fun DashboardEntryList(
    session: PageSession, count: Int,
    /** The list only says what the chart above it draws. */
    besideChart: Boolean = false,
    entry: @Composable (Int) -> Unit,
) {
    val preview = LocalDashboardPreview.current
    var expanded by remember { mutableStateOf(false) }
    val few = if (!preview) DASHBOARD_ROW_PREVIEW else if (besideChart) 0 else 3
    val visible = if (expanded) count else minOf(count, few)
    repeat(visible) { entry(it) }
    if (count > visible && !preview) {
        NessieLink(session.dashboards("moreRows", "count" to count - visible), onClick = { expanded = true })
    }
}

@Composable
internal fun DashboardTableBody(session: PageSession, dataset: DashboardDataset, table: DashboardBinding.Table) {
    val rows = remember(dataset) { dashboardSorted(dataset.rows, table.sortKey, table.ascending) }
    val bound = rows.take(table.maxRows)
    val head = table.columns.first()
    val links = LocalUriHandler.current
    DashboardEntryList(session, bound.size) { index ->
        val row = bound[index]
        fun text(column: DashboardTableColumn) =
            session.dashboardCellText(row.opt(column.key), column.format, dataset.column(column.key)?.type.orEmpty())
        val badge = table.columns.drop(1)
            .firstOrNull { it.display == "badge" && dashboardPlain(row.opt(it.key)) != null }
        // The first column is the title; where it is also a bar, the bar needs a cell of its own.
        val facts = (if (head.display == "bar") listOf(head) else emptyList()) +
            table.columns.drop(1).filter { it.key != badge?.key }
        // A bar is scaled to its column across every row, so asking for more never changes a length.
        fun share(column: DashboardTableColumn): Float? {
            val value = row.dashboardNumber(column.key)
            if (column.display != "bar" || value == null) return null
            val largest = rows.mapNotNull { it.dashboardNumber(column.key) }.maxOrNull() ?: 0.0
            return if (largest > 0) (value / largest).coerceIn(0.0, 1.0).toFloat() else 0f
        }
        NessieDataRow(
            text(head),
            status = badge?.let { text(it) },
            statusTone = dashboardTone(badge?.let { it.tones[dashboardPlain(row.opt(it.key))] }),
            cells = facts.map { NessieDataCell(it.label, text(it), share(it)) },
        )
        for (column in table.columns) {
            val address = column.linkTo?.let { dashboardLink(row.opt(it)) } ?: continue
            NessieLink(text(column), onClick = { links.openUri(address) }, icon = NessieIconName.Link)
        }
    }
    if (rows.size > bound.size) DashboardNote(session.dashboards("moreRows", "count" to rows.size - bound.size))
}
