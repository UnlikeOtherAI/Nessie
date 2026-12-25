package works.nessie.chat

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import works.nessie.ui.*

internal fun dashboardTone(name: String?): NessieTone =
    NessieTone.entries.firstOrNull { it.name.equals(name, ignoreCase = true) } ?: NessieTone.Neutral

private val DASHBOARD_METRIC_ICONS = mapOf(
    "chart" to NessieIconName.Telemetry, "users" to NessieIconName.Users, "revenue" to NessieIconName.Credits,
    "cart" to NessieIconName.AgentStore, "clock" to NessieIconName.Clock, "server" to NessieIconName.Computer,
    "database" to NessieIconName.Database, "bolt" to NessieIconName.Zap, "check" to NessieIconName.CheckCircle,
    "warning" to NessieIconName.Warning,
)

/** One widget, drawn from the server's projection: its title, its body by state, and how old it is. */
@Composable
internal fun DashboardWidgetCard(
    session: PageSession,
    /** Null for a widget shown outside its dashboard, which has only its projection. */
    widget: DashboardWidget?,
    projection: DashboardProjection?,
    failed: Boolean,
    /** Null where the dashboard is read-only. */
    onRetry: (() -> Unit)?,
    /** Somebody else has just changed it, and the reader follows changes. */
    lit: Boolean = false,
    /** Inside a message: no page margin and, as on the web, no caption. */
    embedded: Boolean = false,
    /** On the dashboard's grid, which keeps the page margin itself. */
    inGrid: Boolean = false,
    actions: @Composable ColumnScope.() -> Unit = {},
) {
    val presentation = projection?.definition?.presentation
        ?: DashboardPresentationText(widget?.spec?.obj("presentation") ?: org.json.JSONObject())
    val outline = if (!lit) Modifier else Modifier.border(
        NessieSize.borderWidth * 2, NessieTheme.palette.accent, RoundedCornerShape(NessieRadius.lg),
    )
    val icon = projection?.definition?.icon
    val card: @Composable () -> Unit = {
        NessieCard(outline) {
            Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                DASHBOARD_METRIC_ICONS[icon]?.let { name ->
                    NessieIcon(
                        name, color = NessieColorRole.InkMuted,
                        label = session.dashboards("metric", "icon" to icon.orEmpty()),
                    )
                }
                Column(Modifier.weight(1f)) {
                    NessieCardHeader(
                        title = presentation.title.ifEmpty { session.dashboards("widget") },
                        eyebrow = presentation.subtitle,
                        status = presentation.statusLabel,
                        tone = dashboardTone(presentation.statusTone),
                    )
                }
            }
            if (projection != null) DashboardWidgetBody(session, projection)
            else if (failed) DashboardPlaceholder(session.dashboards("placeholder_unavailable"))
            else NessieSpinner(label = session.dashboards("loading"))
            if (!embedded) presentation.caption?.let { DashboardNote(it) }
            if (projection != null) {
                DashboardNote(session.dashboardFreshness(projection))
                projection.authorityLabel?.let { DashboardNote(it) }
            }
            if (onRetry != null && (projection?.state == "error" || (failed && projection == null))) {
                NessieLink(session.dashboards("retry"), onClick = onRetry, icon = NessieIconName.Refresh)
            }
            actions()
        }
    }
    if (embedded || inGrid) card() else NessiePageMargin { card() }
}

/** "Live · 2 min. ago" and its siblings: a number never appears without its age. */
private fun PageSession.dashboardFreshness(projection: DashboardProjection): String {
    val ago = "time" to dashboardAgo(projection.fetchedAt)
    if (projection.isSnapshot) {
        val moment = projection.fetchedAt?.let { dashboardMoment(it) } ?: dashboards("freshness_pastMoment")
        return dashboards("freshness_snapshot", "time" to moment)
    }
    val label = when (projection.state) {
        "fresh" -> dashboards("freshness_live", ago)
        "stale" -> dashboards("freshness_stale", ago)
        "empty" -> dashboards("freshness_empty", ago)
        "loading" -> dashboards("freshness_firstRefresh")
        "denied" -> dashboards("freshness_noAccess")
        "unsupported" -> dashboards("freshness_adminUpdate")
        else -> if (projection.fetchedAt == null) dashboards("freshness_unavailable")
        else dashboards("freshness_failed", ago)
    }
    val code = projection.errorCode
    return if (code == null || projection.state == "fresh") label else "$label · $code"
}

@Composable
internal fun DashboardNote(text: String) {
    NessieText(text, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
}

@Composable
internal fun DashboardPlaceholder(title: String, detail: String? = null) {
    NessieText(title, role = NessieTextRole.LabelStrong)
    if (detail != null) DashboardNote(detail)
}

/** Every state that cannot produce trustworthy output is a placeholder, never partial output. */
@Composable
private fun DashboardWidgetBody(session: PageSession, projection: DashboardProjection) {
    when (projection.state) {
        "denied" -> DashboardPlaceholder(
            session.dashboards("placeholder_accessTitle"), session.dashboards("placeholder_accessDetail"),
        )
        "unsupported" -> DashboardUnsupported(session)
        "loading" -> NessieSpinner(label = session.dashboards("loading"))
        "empty" -> DashboardPlaceholder(
            session.dashboards("placeholder_emptyTitle"), session.dashboards("placeholder_emptyDetail"),
        )
        else -> DashboardDrawn(session, projection)
    }
}

@Composable
private fun DashboardUnsupported(session: PageSession) {
    DashboardPlaceholder(
        session.dashboards("placeholder_unsupportedTitle"), session.dashboards("placeholder_unsupportedDetail"),
    )
}

@Composable
private fun DashboardDrawn(session: PageSession, projection: DashboardProjection) {
    val definition = projection.definition
    val dataset = projection.dataset
    if (definition == null || dataset == null) {
        if (projection.state == "error") DashboardPlaceholder(session.dashboards("placeholder_unavailable"))
        else DashboardUnsupported(session)
        return
    }
    when (val binding = definition.binding) {
        is DashboardBinding.Stat -> DashboardStatBody(session, definition, dataset, binding)
        is DashboardBinding.Status -> DashboardStatusBody(session, dataset, binding)
        is DashboardBinding.Table -> DashboardTableBody(session, dataset, binding)
        is DashboardBinding.Timeseries -> DashboardTimeseriesBody(session, definition, dataset, binding)
        is DashboardBinding.Bar -> DashboardBarBody(session, definition, dataset, binding)
        is DashboardBinding.Donut -> DashboardDonutBody(session, definition, dataset, binding.categories)
        is DashboardBinding.Gauge -> DashboardGaugeBody(session, definition, dataset, binding)
        is DashboardBinding.Scatter -> DashboardScatterBody(session, definition, dataset, binding)
    }
}
