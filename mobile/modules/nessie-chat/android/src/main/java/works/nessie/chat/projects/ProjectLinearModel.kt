package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

internal data class LinearProjectBoards(val boards: List<JSONObject>, val canModify: Boolean)

private val refusals = mapOf(
    "LINEAR_DESTINATION_NATIVE_DEFAULT" to "nativeDefault",
    "LINEAR_DESTINATION_HAS_NATIVE_TICKETS" to "nativeTickets",
    "LINEAR_DESTINATION_CHANGED" to "changed",
    "LINEAR_SOURCE_CHANGED_RETRY" to "changed",
    "LINEAR_PROJECT_NOT_ACTIVE" to "inactive",
    "LINEAR_PUBLICATION_PENDING" to "publicationPending",
    "LINEAR_DESTINATION_FORBIDDEN" to "permission",
    "LINEAR_OWNER_ACCESS_REVOKED" to "permission",
)

/** Reads one Linear source's board setup, holds the edits and saves them. */
internal class LinearBoards(
    private val settings: BoardSettings,
    private val scope: CoroutineScope,
    val sourceId: String,
    private val projectId: String,
) {
    private val session = settings.session

    var loading by mutableStateOf(true)
        private set
    var loadError by mutableStateOf<String?>(null)
        private set
    var draft by mutableStateOf(LinearDraft.Empty)
        private set
    var projects by mutableStateOf<List<JSONObject>>(emptyList())
        private set
    val destinations = mutableStateMapOf<String, LinearProjectBoards>()
    val unread = mutableStateMapOf<String, Boolean>()
    var configured by mutableStateOf(false)
        private set
    var saving by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    private var setup: JSONObject? = null
    private var saved: LinearBody? = null
    private var pending: Job? = null

    private fun projectPath(id: String) = "/api/v1/tasks/projects/${segment(id)}"

    private val path get() = "${projectPath(projectId)}/sources/${segment(sourceId)}/linear-boards"

    private fun drafted() = LinearDraft.from(
        setup ?: JSONObject(), projectId, session.proj("linearBoards.all"), session.proj("linearBoards.general"),
    )

    /** The setup is taken once; a later save refetches what surrounds it and leaves the person's edits alone. */
    suspend fun load() {
        if (setup != null) return
        loading = true
        loadError = null
        var failure = "linearBoards.loadError"
        try {
            val read = session.projObj(path)
            failure = "linearBoards.projectsError"
            projects = session.projRows("/api/v1/tasks/projects")
            setup = read
            configured = read.optJSONObject("configuration") != null
            draft = drafted()
            saved = draft.body().takeIf { configured }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failed: Exception) {
            loadError = session.proj(failure)
        } finally {
            loading = false
        }
    }

    /** The boards of one destination project and whether the person may change it. */
    suspend fun readDestination(id: String, again: Boolean = false) {
        if (id.isEmpty() || (!again && destinations.containsKey(id))) return
        try {
            val entry = session.projObj(projectPath(id))
            val boards = session.projRows("${projectPath(id)}/boards")
            val project = entry.optJSONObject("project") ?: entry
            val canModify = project.optBoolean("viewerCanWrite") || entry.text("access") == "full"
            destinations[id] = LinearProjectBoards(boards, canModify)
            unread.remove(id)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failed: Exception) {
            unread[id] = true
        }
    }

    /** A pick is saved at once; a typed board name once typing rests. The first setup waits for its button. */
    fun apply(next: LinearDraft, typed: Boolean = false) {
        draft = next
        if (!configured || !next.isReady) return
        error = null
        pending?.cancel()
        pending = scope.launch {
            if (typed) delay(1_200)
            scope.launch { flush() }
        }
    }

    fun create() {
        error = null
        scope.launch { flush() }
    }

    private suspend fun flush() {
        if (saving) return
        saving = true
        try {
            while (draft.isReady && draft.body() != saved) {
                val sent = draft.body()
                val config = session.exchange(path, "PUT", sent.json()).obj("data")
                val unchanged = draft.body() == sent
                draft = draft.adopting(sent, config)
                saved = if (unchanged) draft.body() else sent
                configured = true
                reread()
                // Says "saved" and reads the board settings again.
                settings.change("linearBoards.saveError") {}
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failed: Exception) {
            val key = (failed as? PageFailure)?.let { refusals[it.code] }
            error = session.proj(if (key == null) "linearBoards.saveError" else "linearBoards.errors.$key")
            // A refused change puts the stored routes back; a refused first setup keeps the choices to correct.
            if (configured) {
                draft = drafted()
                saved = draft.body()
            }
        } finally {
            saving = false
        }
    }

    private suspend fun reread() {
        try {
            setup = session.projObj(path)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failed: Exception) {
            error = session.proj("linearBoards.loadError")
        }
        destinations.keys.toList().forEach { readDestination(it, again = true) }
    }
}
