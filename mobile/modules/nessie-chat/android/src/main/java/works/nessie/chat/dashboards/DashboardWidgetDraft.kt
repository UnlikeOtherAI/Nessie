package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject

internal val DASHBOARD_KINDS =
    listOf("stat", "timeseries", "bar", "donut", "gauge", "scatter", "table", "status")
internal val DASHBOARD_TONES = listOf("neutral", "accent", "info", "success", "warning", "danger")
internal val DASHBOARD_ICONS =
    listOf("chart", "users", "revenue", "cart", "clock", "server", "database", "bolt", "check", "warning")

internal class DashboardSource(val id: String, val name: String, val columns: List<DashboardColumn>)

/** A column slot of a kind: the words over it and the column types it takes. */
internal class DashboardSlot(val label: String, val types: Set<String>)

/** A widget being added or changed: the kind, its source and the columns that fill its slots. */
internal class DashboardWidgetDraft(private val session: PageSession) {
    /** Null for a new widget. */
    var widget by mutableStateOf<DashboardWidget?>(null)
        private set
    var kind by mutableStateOf<String?>(null)
    var sourceId by mutableStateOf<String?>(null)
        private set
    var title by mutableStateOf("")
    var tone by mutableStateOf("neutral")
    var icon by mutableStateOf("")
    var primary by mutableStateOf<String?>(null)
    var secondary by mutableStateOf<String?>(null)
    var sources by mutableStateOf<List<DashboardSource>?>(null)
        private set
    var sourcesFailed by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)

    private var initialSource: String? = null
    private var initialSlots: List<String?> = emptyList()

    /** Another source has other columns, so the chosen ones are dropped. */
    fun choose(source: String) {
        if (source == sourceId) return
        sourceId = source
        primary = null
        secondary = null
    }

    /** Starts the form again: empty for a new widget, else filled from the widget. */
    fun start(next: DashboardWidget?) {
        widget = next
        kind = next?.kind?.takeIf { it in DASHBOARD_KINDS }
        sourceId = next?.sourceId
        val spec = next?.spec ?: JSONObject()
        title = spec.obj("presentation").text("title")
        tone = spec.obj("presentation").dashboardString("tone") ?: "neutral"
        icon = spec.obj("options").text("icon")
        val binding = spec.obj("binding")
        fun bound(name: String) = binding.dashboardString(name)
        val series = binding.rows("series").firstOrNull()?.dashboardString("key")
        val slots = when (kind) {
            "stat" -> bound("value") to null
            "timeseries" -> series to bound("x")
            "bar" -> series to bound("category")
            "donut" -> bound("value") to bound("category")
            "gauge" -> bound("value") to bound("target")
            "scatter" -> bound("y") to bound("x")
            "status" -> bound("state") to null
            else -> null to null
        }
        primary = slots.first
        secondary = slots.second
        busy = false
        initialSource = next?.sourceId
        initialSlots = listOf(primary, secondary)
    }

    suspend fun readSources() {
        try {
            sources = session.page("/api/v1/integrations/dashboard-sources").rows("data").mapNotNull { source ->
                source.dashboardString("id")?.let { id ->
                    val columns = source.rows("outputColumns").mapNotNull { column ->
                        column.dashboardString("key")?.let { key ->
                            DashboardColumn(key, column.dashboardString("label") ?: key, column.text("type"))
                        }
                    }
                    DashboardSource(id, source.text("name"), columns)
                }
            }
            sourcesFailed = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Log.w("NessieDashboards", "The sources were not read", error)
            sourcesFailed = true
        }
    }

    val columns: List<DashboardColumn> get() = sources?.firstOrNull { it.id == sourceId }?.columns.orEmpty()

    val primarySlot: DashboardSlot?
        get() = when (kind) {
            "stat", "timeseries", "bar", "donut" -> slot("field_value", "number")
            "gauge" -> slot("currentValue", "number")
            "scatter" -> slot("yValue", "number")
            "status" -> slot("stateColumn", "string", "boolean", "number")
            else -> null
        }

    val secondarySlot: DashboardSlot?
        get() = when (kind) {
            "timeseries" -> slot("timeAxis", "datetime", "string", "number")
            "bar", "donut" -> slot("field_category", "string", "boolean", "number")
            "gauge" -> slot("targetValue", "number")
            "scatter" -> slot("xValue", "number")
            else -> null
        }

    private fun slot(key: String, vararg types: String) = DashboardSlot(session.dashboards(key), types.toSet())

    val canSave: Boolean
        get() {
            if (kind == null || sourceId == null || busy || title.trim().isEmpty()) return false
            return (primarySlot == null || primary != null) && (secondarySlot == null || secondary != null)
        }

    private fun label(key: String): String = columns.firstOrNull { it.key == key }?.label ?: key

    private fun named(key: String, label: String) = JSONObject().put("key", key).put("label", label)

    private fun binding(): JSONObject? {
        val first = primary.orEmpty()
        val second = secondary.orEmpty()
        val bound = JSONObject()
        return when (kind) {
            "stat" -> bound.put("higherIsBetter", true).put("value", first)
            "timeseries" -> bound.put("series", JSONArray().put(named(first, label(first)))).put("x", second)
            "bar" -> bound.put("category", second).put("series", JSONArray().put(named(first, label(first))))
            "donut" -> bound.put("category", second).put("value", first)
            "gauge" -> bound.put("target", second).put("value", first)
            "scatter" -> bound.put("x", second).put("y", first)
            "table" -> bound.put("columns", JSONArray(columns.take(6).map { named(it.key, it.label) }))
            "status" -> bound.put("state", first).put("stateMap", JSONObject())
            else -> null
        }
    }

    /** The whole definition to send. An edit keeps every part of the spec the form does not show,
     * and keeps the binding as it was unless the source or a column changed. */
    fun definition(): JSONObject? {
        val chosen = kind ?: return null
        val source = sourceId ?: return null
        val bound = binding() ?: return null
        val definition = widget?.spec?.let { JSONObject(it.toString()) }
            ?: JSONObject().put("kind", chosen).put("schemaVersion", 1)
        val presentation = definition.optJSONObject("presentation") ?: JSONObject()
        presentation.put("title", title.trim()).put("tone", tone)
        if (widget == null && (chosen == "timeseries" || chosen == "donut")) presentation.put("legend", "bottom")
        definition.put("presentation", presentation).put("sourceId", source)
        if (widget == null || initialSource != source || initialSlots != listOf(primary, secondary)) {
            definition.put("binding", bound)
        }
        if (chosen == "stat") {
            definition.put("options", if (icon.isEmpty()) JSONObject() else JSONObject().put("icon", icon))
        }
        return definition
    }
}
