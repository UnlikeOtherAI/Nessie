package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.NessieToast

/** One dashboard and each widget's own projection, read as separate requests so one refused widget
 * never blanks the rest. */
internal class DashboardPageModel(
    val session: PageSession, val dashboardId: String,
    /** How many widgets, from the top, have their data read: a preview draws only the first. */
    private val widgetLimit: Int = Int.MAX_VALUE,
) {
    var detail by mutableStateOf<DashboardDetail?>(null)
        private set
    var failed by mutableStateOf(false)
        private set
    var loading by mutableStateOf(false)
        private set
    var projections by mutableStateOf(mapOf<String, DashboardProjection>())
        private set
    var failedWidgets by mutableStateOf(setOf<String>())
        private set

    /** The widgets the last read found changed, against the revision before it. */
    var changed by mutableStateOf(setOf<String>())
    var toast by mutableStateOf<NessieToast?>(null)

    /** Whether the project is archived, which makes its dashboards read-only. */
    var archived by mutableStateOf(false)

    val path = "$DASHBOARDS_ROOT/${segment(dashboardId)}"

    suspend fun load() {
        loading = true
        try {
            reload()
        } finally {
            loading = false
        }
    }

    /** The dashboard alone, without its widgets' data: a saved arrangement changes only where they sit. */
    suspend fun readArranged() {
        try {
            detail = DashboardDetail.of(session.get(path))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Log.w("NessieDashboards", "The dashboard was not read", error)
            say(session.dashboards("projects.dashboardDetail.loadError"))
        }
    }

    private fun dataPath(widgetId: String) = "$DASHBOARD_WIDGETS_ROOT/${segment(widgetId)}/data"

    /** What the device kept of this dashboard, shown while it is read again. */
    private suspend fun showKept() {
        val kept = session.keptRead { DashboardDetail.of(session.get(path)) } ?: return
        for (widget in kept.widgets) {
            val data = session.keptRead { DashboardProjection.of(session.get(dataPath(widget.id))) } ?: continue
            projections = projections + (widget.id to data)
        }
        detail = kept
    }

    /** The dashboard may no longer be seen: nothing of it stays on screen. */
    private fun withdraw() {
        detail = null
        projections = emptyMap()
        failedWidgets = emptySet()
        changed = emptySet()
    }

    private suspend fun reload() {
        if (detail == null) showKept()
        val next = try {
            DashboardDetail.of(session.get(path))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Log.w("NessieDashboards", "The dashboard was not read", error)
            if (error.readWithdrawn) withdraw()
            failed = detail == null
            if (detail != null) say(session.dashboards("projects.dashboardDetail.loadError"))
            return
        }
        val before = detail
        if (before != null && before.revision != next.revision) changed = difference(before, next)
        detail = next
        failed = false
        for (widget in next.orderedWidgets.take(widgetLimit)) read(widget.id)
    }

    suspend fun read(widgetId: String) {
        try {
            val value = session.get(dataPath(widgetId))
            projections = projections + (widgetId to DashboardProjection.of(value))
            failedWidgets = failedWidgets - widgetId
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Log.w("NessieDashboards", "A widget was not read", error)
            if (error.readWithdrawn) projections = projections - widgetId
            failedWidgets = failedWidgets + widgetId
        }
    }

    /** Asks the source for new rows. The answer says only that it is queued; a read now shows the
     * state the widget is in meanwhile. */
    suspend fun refresh(widgetId: String) {
        try {
            session.post("$DASHBOARD_WIDGETS_ROOT/${segment(widgetId)}/refresh", JSONObject())
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Log.w("NessieDashboards", "A refresh was refused", error)
            say(session.dashboards("placeholder_unavailable"))
        }
        read(widgetId)
    }

    /** Pull to refresh: what is old or failed is asked for again, then everything is read. */
    suspend fun pull() {
        session.readAfresh()
        val due = projections.values.filter { it.state == "stale" || it.state == "error" }.map { it.widgetId }
        for (widgetId in due) refresh(widgetId)
        load()
    }

    fun say(message: String) {
        toast = NessieToast(message)
    }

    private fun difference(before: DashboardDetail, after: DashboardDetail): Set<String> {
        fun signature(detail: DashboardDetail, id: String): String {
            val spec = detail.widgets.firstOrNull { it.id == id }?.spec?.let(::canonical)
            val places = DASHBOARD_BREAKPOINTS.map { name -> detail.layout[name]?.firstOrNull { it.widgetId == id } }
            return "$spec $places"
        }
        return after.widgets.map { it.id }.filter { signature(before, it) != signature(after, it) }.toSet()
    }

    /** A value with its object keys in order, so two reads of one spec compare equal. */
    private fun canonical(value: Any?): String = when (value) {
        is JSONObject -> value.keys().asSequence().sorted().joinToString(",", "{", "}") {
            "$it:" + canonical(value.opt(it))
        }
        is org.json.JSONArray -> (0 until value.length()).joinToString(",", "[", "]") { canonical(value.opt(it)) }
        else -> value.toString()
    }
}
