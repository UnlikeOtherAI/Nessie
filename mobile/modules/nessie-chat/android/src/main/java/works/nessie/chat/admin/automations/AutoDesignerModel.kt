package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay

/** The workflow on the canvas: reading it, changing it, and saving it as it changes (`useWorkflowGraphIO.ts`). */
internal class AutoDesignerModel(val session: AdminSession, private val draft: AutoStepDraft, id: String?) {
    enum class Mode { Auto, Manual, Overwrite }

    /** What a save would write, to tell a change from none. */
    private data class Stand(val name: String, val steps: List<AutoStep>, val edges: List<AutoEdge>)

    var id by mutableStateOf(id)
        private set
    var name by mutableStateOf("")
        private set
    var graph by mutableStateOf(AutoStepGraph())
        private set
    var ready by mutableStateOf(false)
        private set
    var failed by mutableStateOf(false)
        private set
    var saving by mutableStateOf(false)
        private set
    var conflict by mutableStateOf(false)
        private set
    var message by mutableStateOf<String?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var selected by mutableStateOf<String?>(null)

    /** The settings somebody is writing as JSON do not read as JSON yet. */
    var unreadable by mutableStateOf(false)

    /** The middle of the visible canvas, where the next step goes. */
    var center = Offset.Zero

    private var version: Int? = null
    private var saved: Stand? = null
    private var refused: Stand? = null
    private var retryable = false
    private var timer: Job? = null
    private var fading: Job? = null
    private var kept: KeptPage? = null

    private val stand: Stand get() = Stand(name.trim(), graph.steps, graph.edges)
    private val path: String get() = "/api/v1/workflows/" + segment(id.orEmpty())
    val savable: Boolean get() = graph.steps.isNotEmpty() && name.isNotBlank()
    val canRetrySave: Boolean get() = retryable && ready && !saving && !conflict && error != null && stand == refused
    val step: AutoStep? get() = graph.steps.firstOrNull { it.id == selected }

    // MARK: Reading

    suspend fun load() {
        if (ready) return
        if (id != null) return read()
        val started = draft.load()
        name = started?.first ?: session.adminText("workflows.untitledWorkflow")
        if (started != null) graph = started.second
        saved = stand
        ready = true
    }

    /** Reads what the server has. When a canvas is already here, a failed read leaves it as it is. */
    suspend fun read() {
        if (saving) return
        val held = saved != null
        failed = false
        ready = false
        try {
            val template = session.autoRead(path)
            graph = AutoStepGraph.read(session, template["graph"], template["triggers"])
            name = template["name"].text
            version = template["version"].count
            saved = stand
            refused = null
            selected = null
            unreadable = false
            conflict = false
            error = null
            ready = true
        } catch (stopped: CancellationException) {
            ready = held
            throw stopped
        } catch (_: Exception) {
            failed = !held
            ready = held
            if (held) error = session.adminText("workflows.loadWorkflowsError")
        }
    }

    // MARK: Changing

    fun rename(next: String) {
        name = next
        changed()
    }

    fun edit(change: (AutoStepGraph) -> AutoStepGraph) {
        val next = change(graph)
        // An outcome that is gone, or stops now, takes its connection with it.
        val whole = next.copy(edges = AutoSteps.pruned(next.edges, next.steps))
        if (whole == graph) return
        graph = whole
        changed()
    }

    fun editStep(id: String, change: (AutoStep) -> AutoStep) = edit { graph ->
        graph.copy(steps = graph.steps.map { if (it.id == id) change(it) else it })
    }

    /** Sets settings of a step. An empty one is taken away, so what is kept stays short. */
    fun patch(id: String, patch: AutoPatch) = editStep(id) { step ->
        step.copy(config = AutoValue.of(step.config.patched(patch).fields.filterValues { !it.isNull && it.raw != "" }))
    }

    /** Places a step in the middle of the view, or one column after the step it follows. */
    fun add(source: AutoStepSource, after: Pair<String, String?>?) {
        val previous = graph.steps.firstOrNull { it.id == after?.first }
        val middle = previous?.exit(after?.second)
            ?.let { Offset(it.x + (AutoStep.GAP_X + AutoStep.WIDTH / 2).toFloat(), it.y) } ?: center
        val (x, y) = AutoSteps.place(middle, graph.steps, source.type)
        val step = AutoStep(
            Auto.uuid(), source.name ?: source.label, source.config, source.id, source.type, x, y, source.meta)
        edit { graph ->
            val edge = previous?.let { AutoEdge(it.id, step.id, after?.second) }
                ?.takeIf { edge -> graph.edges.none { it.from == edge.from && it.port == edge.port } }
            graph.copy(steps = graph.steps + step, edges = graph.edges + listOfNotNull(edge))
        }
        selected = step.id
    }

    fun turn(id: String, source: AutoStepSource) = editStep(id) {
        it.copy(config = source.config, label = source.label, meta = source.meta, source = source.id)
    }

    fun remove(id: String) {
        edit { graph ->
            graph.copy(steps = graph.steps.filter { it.id != id },
                edges = graph.edges.filter { it.from != id && it.target != id })
        }
        if (selected == id) selected = null
    }

    fun disconnect(id: String) = edit { graph -> graph.copy(edges = graph.edges.filter { it.id != id }) }

    /** False when the canvas has no such connection to give. */
    fun connect(edge: AutoEdge): Boolean {
        if (!AutoSteps.allows(edge, graph.edges)) return false
        edit { it.copy(edges = it.edges + edge) }
        return true
    }

    // MARK: Saving

    private fun changed() {
        if (error != null && stand != refused) error = null
        schedule()
    }

    private fun schedule() {
        timer?.cancel()
        timer = null
        if (!ready || stand == saved) return
        // A person may leave before the canvas rests; the write then needs a session of its own.
        if (kept == null) kept = session.page.keep()
        timer = autoLaunch {
            delay(if (id == null) 450 else 700)
            timer = null
            settle()
        }
    }

    /** Lets the kept session go once nothing waits to be written. */
    private fun rest() {
        if (saving || timer != null) return
        kept?.release?.invoke()
        kept = null
    }

    /** Saves what waits: a workflow of this team on the server, one nobody has created yet on this phone. */
    suspend fun settle() {
        timer?.cancel()
        timer = null
        if (ready && stand != saved) {
            if (id != null) {
                if (stand != refused) save(Mode.Auto)
            } else if (graph.steps.isEmpty() &&
                name.trim() in listOf(UNTITLED, session.adminText("workflows.untitledWorkflow"))) {
                draft.clear()
                saved = stand
            } else {
                draft.store(name, graph)
                saved = stand
                say(session.adminText("workflows.draftCached"))
            }
        }
        rest()
    }

    private fun say(text: String) {
        message = text
        fading?.cancel()
        fading = autoLaunch {
            delay(2_200)
            message = null
        }
    }

    /** The saved workflow's id. Null when nothing was saved; `error` or `conflict` says why. */
    suspend fun save(mode: Mode): String? {
        if (!ready || saving || conflict && mode != Mode.Overwrite) return null
        timer?.cancel()
        timer = null
        val written = stand
        if (!savable) {
            if (mode != Mode.Auto) error = session.adminText("workflows.testRunNeedsStep")
            return null
        }
        error = null
        retryable = false
        val body = try {
            if (unreadable) throw AutoCanvasRefusal(session.adminText("workflows.configJsonError"), selected)
            graph.body(session, written.name)
        } catch (refusal: AutoCanvasRefusal) {
            refused = written
            error = refusal.message
            if (mode != Mode.Auto && refusal.step != null) selected = refusal.step
            return null
        }
        saving = true
        try {
            val answer = send(body, mode)
            version = answer["version"].count
            saved = written
            refused = null
            conflict = false
            if (id == null) {
                draft.clear()
                id = answer.id
            }
            say(if (mode == Mode.Auto) session.adminText("workflows.draftSaved")
                else session.adminText("workflows.workflowSaved"))
            // What changed while this was being written follows it.
            schedule()
            return answer.id
        } catch (stopped: CancellationException) {
            throw stopped
        } catch (failure: Exception) {
            refused = written
            if (failure.autoCode == "WORKFLOW_TEMPLATE_VERSION_CONFLICT") conflict = true
            else {
                retryable = id != null && version != null && mode != Mode.Overwrite && !failure.refusedDefinitively
                error = reason(failure)
            }
            return null
        } finally {
            saving = false
            rest()
        }
    }

    private suspend fun send(body: AutoValue, mode: Mode): AutoValue {
        if (kept == null) kept = session.page.keep()
        val through = kept?.let { AdminSession(it.session, session.route, session.viewer) } ?: session
        if (id == null) return through.autoSend("POST", "/api/v1/workflows", body)
        // Keeping mine is a person's own decision to overwrite, so it names no version.
        return through.autoSend("PUT", path, body, if (mode == Mode.Overwrite) null else version?.toString())
    }

    /** The most precise thing the server said about a workflow it refused (`save-error.ts`). */
    private fun reason(error: Exception): String {
        val fallback = session.adminText("workflows.saveError")
        val status = (error as? PageFailure)?.code
        if (status == "HTTP_400" && error.autoCode != "WORKFLOW_TEMPLATE_INVALID") {
            val details = error.autoDetails
            val said = details["formErrors"].strings +
                details["fieldErrors"].fields.toSortedMap().values.flatMap { it.strings }
            if (said.isNotEmpty()) return said.joinToString(" ")
            if (error.detail?.text("message") == "Invalid request payload") return fallback
        }
        if (status == "HTTP_403" && error.autoCode == "FORBIDDEN") {
            return session.adminText("common.adminAccessRequired")
        }
        return session.autoError(error, fallback)
    }

    private companion object {
        const val UNTITLED = "Untitled workflow"
    }
}
