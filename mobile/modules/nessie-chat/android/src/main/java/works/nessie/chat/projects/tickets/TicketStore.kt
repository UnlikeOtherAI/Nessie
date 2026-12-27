package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/**
 * One ticket as the sheet reads and changes it: the ticket itself, the lists its fields choose from,
 * and what a save was refused with. A ticket being made is held the same way, as a draft nothing is
 * sent for until it is created.
 */
@Stable
internal class TicketStore(
    val session: PageSession,
    val actions: PageActions,
    val projectId: String,
    val openedBoardId: String?,
    val taskId: String?,
    canWrite: Boolean,
    private val inEpic: String = "",
    val chatTimeline: Boolean = false,
) {
    private val granted = canWrite
    private val vocabulary = setOf("boards", "fields", "iterations", "people", "agents", "labels", "types")

    var task by mutableStateOf(JSONObject())
        private set
    var draft by mutableStateOf(JSONObject())
        internal set
    var loaded by mutableStateOf(false)
        private set
    var failed by mutableStateOf(false)
        private set
    /** The reads that failed, by the part they read, so a section says so instead of standing empty. */
    var failures by mutableStateOf(emptySet<String>())
        private set
    var board: JSONObject? by mutableStateOf(null)
        private set
    var labels by mutableStateOf(emptyList<JSONObject>())
        internal set
    private var labelsBoardId by mutableStateOf("")
    val labelsReady: Boolean get() = boardId.isNotEmpty() && labelsBoardId == boardId
    var types by mutableStateOf(emptyList<JSONObject>())
        private set
    var fields by mutableStateOf(emptyList<JSONObject>())
        private set
    var iterations by mutableStateOf(emptyList<JSONObject>())
        private set
    var people by mutableStateOf(emptyList<JSONObject>())
        private set
    var agents by mutableStateOf(emptyList<JSONObject>())
        private set
    /** Null until read; empty once the ticket has none. */
    var checklist: JSONObject? by mutableStateOf(null)
    var attachments: List<JSONObject>? by mutableStateOf(null)
    var evals: JSONObject? by mutableStateOf(null)
    /** Agents' work on the ticket; null until read. */
    var work: JSONObject? by mutableStateOf(null)
        private set
    /** Where its delivery stands; null until read, empty when the ticket has no checks. */
    var verification: JSONObject? by mutableStateOf(null)
        private set
    var comments by mutableStateOf(emptyList<JSONObject>())
    var commentsNext: String? by mutableStateOf(null)
    /** True until the first page of comments was read or failed. */
    var commentsUnread by mutableStateOf(true)
        private set
    /** The ticket's history, newest first, with what is not read yet and how the page ended. */
    var activity by mutableStateOf(emptyList<JSONObject>())
    var activityNext: String? by mutableStateOf(null)
    var activityEnd by mutableStateOf("")
        private set
    var activityUnread by mutableStateOf(true)
        private set
    var names by mutableStateOf(emptyMap<String, String>())
        private set
    /** Files on their way onto the ticket, each named while it does. */
    var uploads by mutableStateOf(emptyList<TicketUpload>())
    /** Why a file is being taken off the ticket, while its sheet is open. */
    var removalReason by mutableStateOf("")
    /** Files chosen for a comment that has not posted yet. */
    var staged by mutableStateOf(emptyList<StagedFile>())
    /** Words typed into a custom field that the server does not hold yet, by the field; JSON's null clears it. */
    var typedFields by mutableStateOf(emptyMap<String, Any>())
    /** Raised after a write or a read, so a section that keeps its own reads asks for them again. */
    var revision by mutableIntStateOf(0)
        private set
    /** Raised when the tickets this one waits for may have changed; the dependency list follows it. */
    var dependenciesRevision by mutableIntStateOf(0)
        private set

    var onOpenTicket: (String, String) -> Unit = { _, _ -> }
    /** Opens an address of this app under the sheet, which closes first. */
    var onOpenRoute: ((String) -> Unit)? = null
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    /** Notes that something on the ticket changed, so the sections that keep their own reads ask again. */
    fun changed() { revision++ }

    /** Work that must outlive the sheet, such as taking an unposted upload out of storage. */
    fun later(work: suspend () -> Unit) = scope.launch { work() }

    val isCreate: Boolean get() = taskId == null
    val held: JSONObject get() = if (isCreate) draft else task
    val taskPath: String get() = "/api/v1/tasks/${segment(taskId.orEmpty())}"
    val projectPath: String get() = "/api/v1/tasks/projects/${segment(projectId)}"
    val writing: Boolean get() = actions.busy != null
    val vocabularyFailed: Boolean get() = failures.any { it in vocabulary }

    /** The server decides who may change a ticket; the board's own answer stands in until it is read. */
    val editable: Boolean get() = granted && (isCreate || !loaded || task.optBoolean("viewerCanEdit"))

    /** The board a ticket's labels and types live on: its own, or the project's default board. */
    val boardId: String
        get() {
            if (isCreate) return openedBoardId?.takeIf(String::isNotEmpty) ?: board?.id.orEmpty()
            return task.obj("boardPlacement").text("boardId").ifEmpty { task.text("boardId") }
        }
    val columns: List<JSONObject> get() = board?.rows("columns").orEmpty()

    val typeId: String get() = held.obj("type").text("id").ifEmpty { held.text("typeId") }
    val isEpic: Boolean get() = types.firstOrNull { it.id == typeId }?.text("role") == "epic"
    val deadline: String get() = TicketDay.key(held.text("dueDate"))

    /** The labels the ticket wears, as its board names them. */
    val wornLabels: List<JSONObject>
        get() = if (!isCreate) held.rows("labels")
        else (held.optJSONArray("labelIds") ?: JSONArray()).let { ids -> List(ids.length()) { ids.optString(it) } }
            .map { labelId ->
                labels.firstOrNull { it.id == labelId } ?: JSONObject()
                    .put("id", labelId).put("name", session.ticket("taskLabels.unavailable"))
            }

    /** The name a person or an agent is known by; null when no directory names them. */
    fun named(id: String): String? = names[id]?.takeIf(String::isNotBlank)

    /** The name a person or an agent is known by, or the start of an id nobody can name. */
    fun name(id: String): String = named(id) ?: ticketShortId(id)

    /** Who holds the ticket, by name. A private worker's owner is shown as the public assignee. */
    val assigneeName: String
        get() {
            val name = held.text("assigneeName")
            if (name.isNotEmpty() && !held.optBoolean("assigneeDelegated")) return name
            return when (val who = TicketAssignee.of(held)) {
                TicketAssignee.Nobody -> session.ticket("board.assigneeFilter.unassigned")
                is TicketAssignee.User -> people.firstOrNull { it.id == who.id }?.directoryName ?: name
                is TicketAssignee.Agent -> agents.firstOrNull { it.id == who.id }?.text("name") ?: name
            }
        }

    fun setDraft(key: String, value: Any?) {
        draft = JSONObject(draft.toString()).put(key, value ?: JSONObject.NULL)
    }

    suspend fun load() {
        failed = false
        if (isCreate) {
            if (draft.length() == 0) draft = JSONObject().put("priority", "medium")
            readVocabulary()
            if (inEpic.isNotEmpty() && held.text("parentTaskId").isEmpty()) {
                setDraft("parentTaskId", inEpic)
                // The epic's own title, so the field names it.
                read("/api/v1/tasks/${segment(inEpic)}", "epic")?.let { setDraft("parent", it.obj("data")) }
            }
            loaded = true
            return
        }
        // A ticket opened before shows as it was last read while the server is asked again.
        if (!loaded) {
            cachedTicket()?.let {
                task = it
                loaded = true
            }
        }
        try {
            task = withContext(PageReadMode(forceNetwork = true)) { session.projObj(taskPath) }
            if (!session.active()) return
            loaded = true
            coroutineScope {
                listOf(
                    async { readVocabulary() }, async { readActivity() }, async { readHistory() },
                    async { readWork() }, async { readVerification() },
                ).awaitAll()
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (session.active()) ticketReadFailed(error)
        }
    }

    private suspend fun cachedTicket(): JSONObject? = try {
        withContext(PageReadMode(cacheOnly = true)) { session.projObj(taskPath) }
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        Log.d("NessieProjects", "No kept copy of this ticket", error)
        null
    }

    /** Access lost takes the ticket off the screen; any other failure keeps what was last read. */
    private fun ticketReadFailed(error: Exception) {
        Log.i("NessieProjects", "A ticket was not read", error)
        if ((error as? PageFailure)?.code in setOf("HTTP_403", "HTTP_404", "HTTP_410")) {
            task = JSONObject()
            attachments = null
            work = null
            verification = null
            comments = emptyList()
            activity = emptyList()
            loaded = false
            failed = true
        } else if (!loaded) {
            failed = true
        }
    }

    /** The ticket as it stands now: what a refused choice goes back to, and what a landed change shows. */
    suspend fun reread() {
        if (isCreate) return
        try {
            task = session.projObj(taskPath)
            revision++
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (!session.active()) return
            failures = failures + "task"
            ticketReadFailed(error)
        }
    }

    /** One read's answer; null once its failure is noted under `part`, or for no project's own reads. */
    private suspend fun read(path: String, part: String): JSONObject? = try {
        if (projectId.isEmpty() && path.startsWith(projectPath)) null else session.page(path)
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        if (session.active()) failures = failures + part
        null
    }

    /** What one read answered: the rows of an array answer, or none after a failure already noted. */
    private fun JSONObject?.rowsOf(): List<JSONObject> = this?.rows("data").orEmpty()

    /** The project's vocabulary and the people who can be named. */
    suspend fun readVocabulary() {
        failures = failures - vocabulary
        val parts = coroutineScope {
            listOf(
                async { read("$projectPath/boards", "boards") },
                async { if (isCreate) null else read("$projectPath/fields", "fields") },
                async { read("$projectPath/iterations", "iterations") },
                async { read("/api/v1/tasks/assignees", "people") }, async { read("/api/v1/agents", "agents") },
            ).awaitAll()
        }
        if (!session.active()) return
        fields = parts[1].rowsOf()
        iterations = parts[2].rowsOf()
        people = parts[3].rowsOf()
        agents = parts[4].rowsOf()
        board = parts[0].rowsOf().let { boards ->
            boards.firstOrNull { it.id == boardId } ?: boards.firstOrNull { it.optBoolean("isDefault") }
                ?: boards.firstOrNull()
        }
        indexActivityNames()
        readBoardVocabulary()
    }

    suspend fun readActivityNames() {
        people = read("/api/v1/tasks/assignees", "people").rowsOf()
        agents = read("/api/v1/agents", "agents").rowsOf()
        indexActivityNames()
    }

    private fun indexActivityNames() {
        names = buildMap {
            people.filter { it.text("displayName").isNotBlank() }.forEach { put(it.id, it.text("displayName")) }
            agents.filter { it.text("name").isNotBlank() }.forEach { put(it.id, it.text("name")) }
            if (task.text("assigneeUserId").isNotEmpty()) put(task.text("assigneeUserId"), task.text("assigneeName"))
            if (task.text("assigneeAgentId").isNotEmpty()) put(task.text("assigneeAgentId"), task.text("assigneeName"))
        }.filterValues { it.isNotBlank() }
    }

    /** What belongs to the ticket's home board: the labels and the types a ticket on it may wear. */
    suspend fun readBoardVocabulary() {
        failures = failures - setOf("labels", "types")
        labelsBoardId = ""
        if (boardId.isEmpty()) {
            labels = emptyList()
            types = emptyList()
            return
        }
        val requestedBoard = boardId
        val home = "$projectPath/boards/${segment(requestedBoard)}"
        val parts = coroutineScope {
            listOf(async { read("$home/labels", "labels") }, async { read("$home/types", "types") }).awaitAll()
        }
        if (!session.active() || requestedBoard != boardId) return
        labels = parts[0]?.obj("data")?.rows("labels").orEmpty()
        if (parts[0] != null) labelsBoardId = requestedBoard
        types = parts[1]?.obj("data")?.rows("types").orEmpty()
    }

    /** The ticket's own activity: its checklist, its files, its evals and its comments. */
    suspend fun readActivity() = coroutineScope {
        listOf(async { readChecklist() }, async { readAttachments() }, async { readEvals() }, async { readComments() })
            .awaitAll()
    }

    /** One part of the ticket's activity, read on its own; a failed read is noted under its part. */
    private suspend fun readPart(suffix: String, part: String, take: (JSONObject?) -> Unit) {
        failures = failures - part
        val value = read("$taskPath/$suffix", part)
        if (!session.active()) return
        take(value)
        revision++
    }

    suspend fun readChecklist() = readPart("checklist", "checklist") { value ->
        // A ticket with no checklist yet is answered with a null: the sheet draws an empty record.
        val data = value?.opt("data")
        checklist = if (data == null || data == JSONObject.NULL) JSONObject() else data as JSONObject
    }

    suspend fun readAttachments() = readPart("attachments", "attachments") { value ->
        attachments = value?.obj("data")?.rows("attachments")
    }

    suspend fun readEvals() = readPart("evals", "evals") { value -> evals = value?.obj("data") }

    /** Work and delivery keep what was shown when a read fails. Neither raises `revision`: they are
     * polled, and the sections that follow it would read again every time. */
    suspend fun readWork() {
        failures = failures - "work"
        val value = read("$taskPath/work", "work")
        if (session.active() && value != null) work = value.obj("data")
    }

    suspend fun readVerification() {
        failures = failures - "verification"
        val value = read("$taskPath/live-verification", "verification")
        if (session.active() && value != null) verification = value.obj("data")
    }

    /** What a frame of the event stream said changed, read again through its own entitled read. Null
     * for every part, which is also what a frame from a writer that names none means. */
    suspend fun refreshLive(parts: Set<String>?) {
        if (isCreate || !loaded) return
        val everything = parts == null
        val wanted = parts ?: LIVE_PARTS
        // A card, a ticket shown in a conversation and a board's counts read the ticket itself.
        val card = listOf("comments", "files", "grouping", "evals", "dependencies")
        coroutineScope {
            listOf(
                async { if (everything || wanted.any { it in card }) reread() },
                async { if (everything || "checklist" in wanted) readChecklist() },
                async { if (everything || "files" in wanted) readAttachments() },
                async { if (everything || "evals" in wanted) readEvals() },
                async { if (everything || "comments" in wanted) readComments() },
                async { if (everything || "rules" in wanted) readWork() },
                async { if (everything || "rules" in wanted || "evals" in wanted) readVerification() },
                // Every change leaves a row in the ticket's history.
                async { readHistory() },
            ).awaitAll()
        }
        if (session.active() && (everything || "grouping" in wanted || "dependencies" in wanted)) {
            dependenciesRevision++
        }
    }

    /** The newest comments, or those after the ones already shown. */
    suspend fun readComments(older: Boolean = false) {
        failures = failures - "comments"
        val after = commentsNext?.takeIf { older }?.let { "&cursor=${segment(it)}" }.orEmpty()
        val page = read("$taskPath/comments?limit=50$after", "comments")
        if (!session.active()) return
        commentsUnread = false
        if (page != null) takeComments(page.obj("data"), older)
    }

    private fun takeComments(page: JSONObject, appending: Boolean) {
        val seen = (if (appending) comments else emptyList()).map { it.id }.toMutableSet()
        comments = (if (appending) comments else emptyList()) + page.rows("comments").filter { seen.add(it.id) }
        commentsNext = page.text("nextCursor").ifEmpty { null }
        revision++
    }

    /** The parts of a ticket a frame of the event stream can name (`TaskActivityChange`). */
    companion object {
        val LIVE_PARTS = setOf("comments", "files", "checklist", "documents", "evals", "grouping", "dependencies")
    }

    /** One page of the ticket's history: the newest 20 changes, or those older than the last one shown. */
    suspend fun readHistory(older: Boolean = false) {
        failures = failures - "activity"
        val before = activityNext?.takeIf { older && it.isNotEmpty() }?.let { "?before=${segment(it)}" }.orEmpty()
        val timeline = if (!chatTimeline) "" else if (before.isEmpty()) "?timeline=1" else "&timeline=1"
        val path = "$taskPath/activity$before$timeline"
        val page = read(path, "activity")?.obj("data")
        if (!session.active()) return
        activityUnread = false
        if (page == null) return
        val seen = (if (older) activity else emptyList()).map { it.id }.toMutableSet()
        activity = (if (older) activity else emptyList()) + page.rows("entries").filter { seen.add(it.id) }
        activityNext = page.text("next").takeIf { page.optBoolean("more") }
        activityEnd = page.text("end")
    }
}
