package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** The dashboard's saved versions, newest first; an agent's entry says so. */
@Composable
internal fun DashboardVersionsList(session: PageSession, path: String) {
    val scope = rememberCoroutineScope()
    var versions by remember(path) { mutableStateOf(listOf<JSONObject>()) }
    var cursor by remember(path) { mutableStateOf<String?>(null) }
    var paging by remember(path) { mutableStateOf<NessiePagingState>(NessiePagingState.Loading) }

    suspend fun read() {
        paging = NessiePagingState.Loading
        try {
            val after = cursor?.let { "&cursor=${segment(it)}" }.orEmpty()
            val page = session.page("$path/versions?limit=30$after")
            versions = versions + page.rows("data")
            cursor = page.obj("meta").dashboardString("nextCursor")
            paging = if (cursor == null) NessiePagingState.Finished else NessiePagingState.More
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Log.w("NessieDashboards", "The versions were not read", error)
            paging = NessiePagingState.Failed(session.dashboards("versionError"))
        }
    }

    LaunchedEffect(path) { read() }
    versions.forEach { version ->
        val agent = if (version.text("authorType") == "agent") " " + session.dashboards("agent") else ""
        NessieListRow(
            version.text("summary"), subtitle = session.dashboardMoment(version.text("createdAt")) + agent,
            titleLines = 6, subtitleLines = 3,
        )
    }
    if (versions.isEmpty() && paging == NessiePagingState.Finished) {
        NessiePageMargin { DashboardNote(session.dashboards("noVersions")) }
    }
    NessieLoadMore(paging, onClick = { scope.launch { read() } })
}
