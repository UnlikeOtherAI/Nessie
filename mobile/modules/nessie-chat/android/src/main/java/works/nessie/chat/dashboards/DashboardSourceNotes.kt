package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Where a widget's figures come from, as the dashboard names it; the designer may hide a source. */
internal class DashboardAttribution(val sourceId: String, val label: String?, val visible: Boolean) {
    companion object {
        fun of(value: JSONObject): DashboardAttribution = DashboardAttribution(
            value.text("sourceId"), value.dashboardString("label"), value.optBoolean("visible", true),
        )
    }
}

/** "Source notes", under a dashboard opened from a conversation. `path` is the dashboard's own. */
@Composable
internal fun DashboardSourceNotes(
    session: PageSession, path: String, revision: Int, attributions: List<DashboardAttribution>,
) {
    var values by remember(path) { mutableStateOf<List<JSONObject>>(emptyList()) }
    LaunchedEffect(path, revision) {
        try {
            values = session.projRows("$path/source-notes")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Log.w("NessieDashboards", "The source notes were not read", error)
            if (error.readWithdrawn) values = emptyList()
        }
    }
    val lines = values.mapNotNull { session.sourceNoteLine(it, attributions) }
    if (lines.isEmpty()) return
    NessieSection(title = session.dashboards("sourceNotes")) {
        lines.forEach { NessiePageMargin { DashboardNote(it) } }
    }
}

/** "Sales · static import · reference · address · digest 1a2b3c4d5e6f". */
private fun PageSession.sourceNoteLine(value: JSONObject, attributions: List<DashboardAttribution>): String? {
    val attribution = attributions.firstOrNull { it.sourceId == value.text("id") }
    if (attribution?.visible == false) return null
    val kind = if (value.text("kind") == "static") dashboards("staticImport") else dashboards("httpsSource")
    val digest = value.dashboardString("contentDigest")?.let { dashboards("digest") + " " + it.take(12) }
    return listOfNotNull(
        attribution?.label ?: value.text("name"), kind, value.dashboardString("sourceReference"),
        value.dashboardString("canonicalUrl"), digest,
    ).filter { it.isNotEmpty() }.joinToString(" · ")
}
