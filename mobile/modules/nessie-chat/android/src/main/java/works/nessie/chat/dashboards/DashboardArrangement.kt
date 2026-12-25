package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.NessieSaveState

/** The three arrangements by breakpoint name, as the server holds them. */
internal typealias DashboardLayouts = Map<String, List<DashboardRect>>

/** Every widget has a place in each arrangement, and nothing else does. */
internal val DashboardDetail.completeLayout: DashboardLayouts
    get() {
        val ids = widgets.map { it.id }
        return listOf(Triple("lg", 12, 6), Triple("md", 8, 4), Triple("sm", 4, 4)).associate { (name, columns, width) ->
            name to dashboardCompleted(layout[name].orEmpty(), ids, columns, width)
        }
    }

private fun DashboardLayouts.wire(): JSONObject = JSONObject().also { body ->
    for ((name, rects) in this) body.put(name, JSONArray(rects.map { it.wire() }))
}

/** Edit mode's arrangement, saved at the end of each drag, resize or menu step as the web saves it: one
 * request at a time with the revision last read as `If-Match`, and one version per sitting, sealed on Done. */
internal class DashboardArrangement(private val model: DashboardPageModel) {
    /** The layout being arranged; null outside edit mode, when the dashboard's own is shown. */
    var edited by mutableStateOf<DashboardLayouts?>(null)
        private set
    var state by mutableStateOf(NessieSaveState.Idle)
        private set

    /** Somebody else's change arrived first: the dashboard was read again. */
    var conflict by mutableStateOf(false)
        private set

    val editing: Boolean get() = edited != null

    /** Saves outlive the page: a person may leave it while one is on its way. */
    private val work = MainScope()
    private var kept: KeptPage? = null
    private var revision = 0
    private var pending: DashboardLayouts? = null
    private var sending: Job? = null
    private var unsealed = false
    private val writer: PageSession get() = kept?.session ?: model.session

    fun begin(detail: DashboardDetail) {
        if (kept == null) kept = model.session.keep()
        revision = detail.revision
        pending = null
        conflict = false
        state = NessieSaveState.Idle
        edited = detail.completeLayout
    }

    /** While nothing of this editor's is unsent, a dashboard that moved on is taken as it arrives. */
    fun adopt(detail: DashboardDetail) {
        if (!editing || sending != null || pending != null || detail.revision <= revision) return
        revision = detail.revision
        edited = detail.completeLayout
    }

    fun commit(layout: DashboardLayouts) {
        if (layout == edited) return
        edited = layout
        pending = layout
        unsealed = true
        conflict = false
        send()
    }

    fun retry() {
        if (pending != null) send()
    }

    fun finish() {
        edited = null
        seal()
    }

    /** Leaving edit mode, or the page: the arrangement its saves wrote becomes a version. */
    fun seal() {
        val seals = unsealed
        unsealed = false
        if (seals && pending != null) send()
        val last = sending
        work.launch {
            last?.join()
            if (seals && pending != null) {
                pending = null
                model.say(model.session.dashboards("common.autosave.failed"))
            } else if (seals) {
                try {
                    writer.post("${model.path}/versions", JSONObject())
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    Log.w("NessieDashboards", "The arrangement was not sealed", error)
                    model.say(model.session.dashboards("common.autosave.failed"))
                }
            }
            if (!editing) {
                kept?.release?.invoke()
                kept = null
            }
        }
    }

    private fun send() {
        if (sending?.isActive == true) return
        sending = work.launch {
            while (true) {
                val layout = pending ?: break
                pending = null
                state = NessieSaveState.Saving
                try {
                    val saved = writer.fenced("${model.path}/layout", "PUT", layout.wire(), revision)
                    revision = maxOf(revision, saved.optInt("revision"))
                    if (model.session.active()) model.readArranged()
                    if (pending == null) state = NessieSaveState.Saved
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    Log.w("NessieDashboards", "The arrangement was not saved", error)
                    state = NessieSaveState.Failed
                    if ((error as? PageFailure)?.detail?.text("code") != "DASHBOARD_REVISION_CONFLICT") {
                        pending = pending ?: layout
                        break
                    }
                    conflict = true
                    pending = null
                    if (model.session.active()) model.readArranged()
                    model.detail?.let { detail ->
                        revision = detail.revision
                        if (editing) edited = detail.completeLayout
                    }
                }
            }
            sending = null
        }
    }
}
