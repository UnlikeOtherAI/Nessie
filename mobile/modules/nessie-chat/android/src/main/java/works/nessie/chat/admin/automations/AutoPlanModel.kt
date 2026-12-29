package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException

/** A paused or cancelled run can still have a waiting step in its saved cursor. */
internal val AutoValue.acceptsWorkflowDecisions: Boolean get() = this["status"].text == "waiting"

internal fun AutoValue.withWorkflowControlReceipt(receipt: AutoValue): AutoValue =
    patched(mapOf("status" to receipt["status"], "version" to receipt["version"]))

/**
 * The version 2 designer: a team's workflows with their versions, installations and runs, and one ticket's own plan
 * (`useWorkflowV2`). Everything is one command at a time.
 */
internal class AutoPlanModel(val session: AdminSession) {
    data class Draft(val name: String, val graph: AutoValue, val id: String = "", val version: Int = 0) {
        fun needsSave(saved: Draft?, advanced: String?) =
            this != saved || advanced != null && advanced != graph.pretty()

        fun alreadyPublished(receipt: Pair<String, Int>?, revisions: List<AutoValue>) =
            receipt == (id to version) || revisions.any { it["version"].count == version }
    }

    /** JSON that does not read. */
    private class Unreadable : Exception()

    /** An answer that is not the one asked for. */
    private class Astray : Exception()

    val starters = AutoPlanStarters(session)
    var canManage by mutableStateOf<Boolean?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var message by mutableStateOf("")
        private set
    var mode by mutableStateOf(if (session.query["view"] == "ticket") "ticket" else "team")
        private set
    var workflows by mutableStateOf(emptyList<AutoValue>())
        private set
    var starter by mutableStateOf(AutoPlanStarters.ALL.first())
        private set
    var draft by mutableStateOf(fresh(AutoPlanStarters.ALL.first()))
        private set
    private var savedDraft by mutableStateOf<Draft?>(null)
    private var lastPublication by mutableStateOf<Pair<String, Int>?>(null)
    var installation by mutableStateOf("")
        private set
    var runId by mutableStateOf("")
        private set
    var execution by mutableStateOf<AutoValue?>(null)
        private set
    var ticket by mutableStateOf(session.query["ticket"].orEmpty())
        private set
    var plan by mutableStateOf<AutoValue?>(null)
    var preview by mutableStateOf(AutoValue.NULL)
        private set
    var showsUnits by mutableStateOf(false)

    /** The graph or plan somebody is writing as JSON. */
    var advanced by mutableStateOf<String?>(null)
        private set
    var binding by mutableStateOf("{}")
    private var planVersion = 0
    private var begun = false

    private fun fresh(starter: String) = Draft(starters.word(starter), starters.graph(starter))

    // MARK: What is on screen

    val isTicket: Boolean get() = canManage == false || mode == "ticket"
    val workflow: AutoValue? get() = if (draft.id.isEmpty()) null else workflows.firstOrNull { it.id == draft.id }
    private val latest: AutoValue? get() = workflow?.get("revisions")?.items?.firstOrNull()

    // Publish carries a saved version, never the name or graph on the screen.
    val needsSaveForPublication: Boolean get() = !isTicket && pinned == null && draft.id.isNotEmpty() &&
        draft.needsSave(savedDraft, advanced)

    val canPublish: Boolean get() = canManage == true && !isTicket && pinned == null && draft.id.isNotEmpty() &&
        !needsSaveForPublication &&
        !draft.alreadyPublished(lastPublication, workflow?.get("revisions")?.items.orEmpty())

    val published: AutoValue? get() {
        val running = execution?.get("revisionId")?.text.orEmpty()
        return workflow?.get("revisions")?.items?.firstOrNull { it.id == running } ?: latest
    }

    /** The run being looked at. While it is, nothing of the workflow can be changed. */
    val pinned: AutoValue? get() =
        execution?.takeIf { !isTicket && it["installationId"].text == installation }

    val issue: String? get() = published?.get("installations")?.items?.firstOrNull { it.id == installation }
        ?.let { Auto.filled(it["healthIssue"].text) }

    val revisions: List<Pair<String, String>> get() = workflows.flatMap { workflow ->
        workflow["revisions"].items.map { it.id to workflow["name"].text + " · v" + it["version"].count }
    }

    /** The ticket's plan, while its work units are shown in place of its steps. */
    val units: AutoValue? get() = plan.takeIf { isTicket && showsUnits }
    val graph: AutoValue get() = if (isTicket) plan?.get("graph") ?: draft.graph else draft.graph
    val diagram: AutoValue get() =
        units?.let { AutoPlanGraph.units(session, it) } ?: pinned?.get("graph") ?: graph
    val locked: Boolean get() = canManage != true || pinned != null || busy || isTicket && plan == null

    fun change(next: AutoValue) {
        if (locked) return
        val units = units
        val plan = plan
        when {
            units != null -> this.plan = AutoPlanGraph.plan(units, next)
            isTicket && plan != null -> this.plan = plan.setting("graph", next)
            else -> {
                message = ""
                draft = draft.copy(graph = next)
            }
        }
    }

    fun rename(next: String) {
        message = ""
        draft = draft.copy(name = next)
    }

    fun editAdvanced(next: String?) {
        message = ""
        advanced = next
    }

    // MARK: Commands

    private suspend fun call(command: String, vararg args: Pair<String, Any?>): AutoValue =
        session.autoSend("POST", "/api/v1/workflows/v2/$command", autoObject(*args))

    private fun perform(work: suspend () -> Unit) {
        if (busy) return
        busy = true
        message = ""
        autoLaunch {
            try {
                work()
            } catch (stopped: CancellationException) {
                throw stopped
            } catch (_: Unreadable) {
                message = session.adminText("workflows.invalidJson")
            } catch (failed: Exception) {
                message = if (failed.autoCode == "WORKFLOW_INVALID") {
                    session.adminText("workflows.editorV2.retryHint")
                } else {
                    session.adminText("workflows.editorV2.unavailable")
                }
            } finally {
                busy = false
            }
        }
    }

    private suspend fun refresh() {
        workflows = call("workflow_list", "version" to 2).items
    }

    private fun loadDefinition(row: AutoValue) {
        draft = Draft(row["name"].text, row["graph"], row.id, row["version"].count)
        savedDraft = draft
    }

    fun begin() {
        if (begun) return
        begun = true
        initialise()
    }

    fun initialise() = perform {
        val manage = call("workflow_capabilities_list")["canManage"].yes
        if (manage) refresh()
        if (ticket.isNotEmpty()) readPlan(manage)
        val requested = Auto.filled(session.query["run"])
        if (manage && requested != null) {
            val run = call("workflow_run_get", "runId" to requested)
            val revision = call("workflow_revision_get", "revisionId" to run["revisionId"].text)
            loadDefinition(call("workflow_get", "definitionId" to revision["definitionId"].text))
            installation = run["installationId"].text
            runId = run.id
            execution = run
        }
        // Until every requested read succeeds, keep Retry in place of the starter.
        canManage = manage
    }

    // MARK: The team's workflows

    fun chooseMode(next: String) {
        mode = next
        advanced = null
        message = ""
    }

    /** A workflow of the team, or a starter by its name. */
    fun chooseWorkflow(value: String) = perform {
        if (value in AutoPlanStarters.ALL) {
            starter = value
            savedDraft = null
            draft = fresh(value)
        } else {
            loadDefinition(call("workflow_get", "definitionId" to value))
        }
        installation = first()
        binding = "{}"
        execution = null
        runId = ""
        advanced = null
        plan = null
        preview = AutoValue.NULL
    }

    private fun first(): String = latest?.get("installations")?.items?.firstOrNull()?.id.orEmpty()

    fun chooseInstallation(next: String) {
        installation = next
        binding = "{}"
        runId = ""
        execution = null
    }

    fun chooseRun(next: String) {
        runId = next
        execution = null
    }

    fun save() = perform {
        if (canManage != true || pinned != null) return@perform
        if (isTicket) savePlan() else saveGraph()
        advanced = null
        message = session.adminText("workflows.savedWorkflow")
    }

    private fun written(value: AutoValue): AutoValue {
        val text = advanced ?: return value
        return AutoValue.parse(text)?.takeIf { it.isObject } ?: throw Unreadable()
    }

    private suspend fun saveGraph() {
        val now = draft
        val body = arrayOf("name" to now.name, "graph" to written(graph), "idempotencyKey" to Auto.uuid())
        loadDefinition(if (now.id.isEmpty()) call("workflow_create", *body) else {
            call("workflow_update", *body, "definitionId" to now.id, "expectedVersion" to now.version)
        })
        refresh()
    }

    fun publish() = perform {
        if (!canPublish) return@perform
        call("workflow_publish", "definitionId" to draft.id, "expectedVersion" to draft.version,
            "idempotencyKey" to Auto.uuid())
        lastPublication = draft.id to draft.version
        installation = ""
        refresh()
    }

    fun install() = perform {
        val revision = published
        if (canManage != true || revision == null || pinned != null) return@perform
        val saved = call("workflow_install", "revisionId" to revision.id, "idempotencyKey" to Auto.uuid())
        refresh()
        installation = saved.id
    }

    /** Lets the workflow run with this person's own access when nobody is there, or takes that back. */
    fun grant(accept: Boolean) = perform {
        if (canManage != true || installation.isEmpty()) return@perform
        call("grants/decision", "installationId" to installation, "accept" to accept)
        refresh()
        message = if (accept) session.adminText("workflows.active") else session.adminText("workflows.v2.revoke")
    }

    fun bind() = perform {
        if (canManage != true || installation.isEmpty() || pinned != null) return@perform
        val selector = AutoValue.parse(binding)?.takeIf { it.isObject } ?: throw Unreadable()
        call("workflow_binding_set", "installationId" to installation, "selector" to selector,
            "idempotencyKey" to Auto.uuid())
        message = session.adminText("workflows.savedWorkflow")
    }

    // MARK: Runs

    fun start() = perform {
        if (canManage != true || installation.isEmpty() || pinned != null) return@perform
        val body = arrayOf("installationId" to installation, "idempotencyKey" to Auto.uuid())
        val run = if (ticket.isEmpty()) call("workflow_run", *body) else {
            call("workflow_run", *body, "ticketId" to ticket)
        }
        runId = run.id
        execution = null
        message = session.adminText("workflows.v2.pending")
    }

    fun readRun() = perform {
        if (canManage != true || installation.isEmpty() || runId.isEmpty()) return@perform
        val run = call("workflow_run_get", "runId" to runId)
        if (run["installationId"].text != installation) throw Astray()
        execution = run
    }

    fun closeRun() {
        execution = null
        chooseInstallation(first())
    }

    fun control(command: String) = perform {
        val run = pinned
        if (canManage != true || run == null) return@perform
        val receipt = call(command, "runId" to run.id, "expectedVersion" to run["version"].count,
            "idempotencyKey" to Auto.uuid())
        execution = run.withWorkflowControlReceipt(receipt)
        execution = call("workflow_run_get", "runId" to run.id)
    }

    fun decide(node: String, outcome: String) = perform {
        val run = pinned
        if (canManage != true || run == null || !run.acceptsWorkflowDecisions) return@perform
        call("approvals/decision", "runId" to run.id, "nodeId" to node, "outcome" to outcome,
            "expectedVersion" to run["version"].count)
        execution = call("workflow_run_get", "runId" to run.id)
    }

    // MARK: One ticket's plan

    fun chooseTicket(next: String) {
        ticket = next
        preview = AutoValue.NULL
        plan = null
        advanced = null
    }

    fun loadPlan() = perform { readPlan(canManage == true) }

    private suspend fun readPlan(manage: Boolean) {
        val live = if (manage) call("workflow_context_preview", "ticketId" to ticket) else AutoValue.NULL
        val saved = call("workflow_plan_get", "ticketId" to ticket)
        preview = live
        planVersion = saved["version"].count
        plan = when {
            !saved["plan"].isNull -> saved["plan"]
            manage -> autoObject(
                "ticketId" to ticket, "revisionId" to published?.id.orEmpty(), "graph" to draft.graph,
                "dependencies" to emptyList<Any>(), "workUnits" to emptyList<Any>())
            else -> null
        }
        if (plan == null) message = session.adminText("workflows.editorV2.noPlan")
    }

    private suspend fun savePlan() {
        val next = written(plan ?: throw Astray())
        if (next["ticketId"].text != ticket) throw Astray()
        val saved = call("workflow_plan_update", "plan" to next, "expectedVersion" to planVersion,
            "idempotencyKey" to Auto.uuid())
        planVersion = saved["version"].count
        plan = next
    }

    fun loadRevision(revision: String) {
        if (revision.isEmpty()) return
        perform {
            if (canManage != true || plan == null) return@perform
            val found = call("workflow_revision_get", "revisionId" to revision)
            plan = plan?.patched(mapOf("revisionId" to revision, "graph" to found["graph"]))
            advanced = null
        }
    }

    companion object {
        /** What can be done to a run in each of its states. */
        val CONTROLS: List<Pair<String, List<String>>> = listOf(
            "workflow_pause" to listOf("pending", "waiting"),
            "workflow_resume" to listOf("paused", "waiting", "reconciling"),
            "workflow_retry" to listOf("failed"),
            "workflow_cancel" to listOf("pending", "waiting", "paused", "failed", "reconciling"))
    }
}
