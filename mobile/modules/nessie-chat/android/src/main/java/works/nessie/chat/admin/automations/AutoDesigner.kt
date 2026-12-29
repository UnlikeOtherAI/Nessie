package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalContext
import works.nessie.ui.NessieTone

/** The workflow designer. Version 2 of the workflow engine has a canvas of its own (`WorkflowDesigner.tsx`). */
@Composable
internal fun AutoDesigner(session: AdminSession, id: String?) {
    when {
        session.query["schema"] == "2" -> key(session.query["ticket"], session.query["run"]) { AutoPlan(session) }
        session.viewer.isOwnerOrAdmin -> AutoStepDesigner(session, id)
        else -> AutoScreen(session, session.adminText("workflows.designer")) {
            empty("denied", adminText("common.adminAccessRequired"))
        }
    }
}

/** Steps one after another, forking only at a classifier. */
@Composable
private fun AutoStepDesigner(session: AdminSession, id: String?) {
    val context = LocalContext.current
    val page = remember(session.page.route.owner, id) { AutoStepPage(session, AutoStepDraft(context, session), id) }
    val test = page.test
    AutoLoad {
        page.model.load()
        page.sources.load()
        test.load()
    }
    AutoLoad(test.runId) { test.follow() }
    // What was typed a moment ago is saved, not lost, when the person leaves.
    val visible = visibleReadKey()
    DisposableEffect(page, visible) { onDispose { autoLaunch { page.model.settle() } } }
    AutoScreen(session, session.adminText("workflows.designer"), page.sheet(), page.sources::load) {
        page.lines(this)
    }
}

private class AutoStepPage(private val session: AdminSession, draft: AutoStepDraft, id: String?) : AutoCanvasActions {
    private sealed interface Panel {
        data class Add(val after: Pair<String, String?>?) : Panel
        data class Connect(val from: String, val port: String?) : Panel
        data class Link(val id: String) : Panel
    }

    val model = AutoDesignerModel(session, draft, id)
    val sources = AutoDesignerSources(session)
    val test = AutoDesignerTest(model)
    private var panel by mutableStateOf<Panel?>(null)

    private val steps: List<AutoStep> get() = model.graph.steps
    private val edges: List<AutoEdge> get() = model.graph.edges

    // MARK: The screen

    fun lines(lines: AutoLines): Unit = with(lines) {
        if (model.failed) {
            notice("error", adminText("workflows.loadWorkflowsError"), NessieTone.Danger)
            return@with button("retry", adminText("common.retry")) { autoLaunch { model.read() } }
        }
        if (!model.ready) return@with loading("loading", adminText("workflows.loadingWorkflow"))
        field("name", adminText("workflows.workflowName"), model.name) { model.rename(it) }
        custom("canvas") {
            AutoCanvas(session, steps, edges, this@AutoStepPage, model.selected, (panel as? Panel.Link)?.id) {
                describe(it)
            }
        }
        if (steps.isEmpty()) empty("empty", adminText("workflows.emptyTitle"), adminText("workflows.emptyHelp"))
        button("add", adminText("workflows.addStep"), primary = true) { panel = Panel.Add(null) }
        standing(this)
        for (step in steps) row("step-" + step.id, step.label, describe(step)) { select(step.id) }
    }

    /** Whether it is saved, whose version wins, and how the test run went. */
    private fun standing(lines: AutoLines): Unit = with(lines) {
        val error = model.error ?: test.error
        if (error != null) notice("error", error, NessieTone.Danger)
        if (model.conflict) {
            notice("stale", adminText("workflows.staleWorkflow"), NessieTone.Warning)
            button("theirs", adminText("workflows.takeTheirs")) { autoLaunch { model.read() } }
            return@with button("mine", adminText("workflows.keepMine")) {
                autoLaunch { model.save(AutoDesignerModel.Mode.Overwrite) }
            }
        }
        val message = model.message
        if (model.saving) loading("saving", adminText("workflows.saving"))
        else if (message != null && error == null) notice("saved", message)
        val blocked = !model.savable || model.saving
        if (model.canRetrySave) {
            button("retry-save", adminText("common.autosave.retry")) {
                autoLaunch { model.save(AutoDesignerModel.Mode.Manual) }
            }
        }
        if (model.id == null) {
            button("create", adminText("workflows.createWorkflow"), disabled = blocked) {
                autoLaunch { model.save(AutoDesignerModel.Mode.Manual) }
            }
        }
        val label = when {
            test.starting -> adminText("workflows.starting")
            test.running -> adminText("workflows.running")
            else -> adminText("workflows.testRun")
        }
        button("test", label, disabled = blocked || test.starting || test.running) { test.start() }
        if (test.status.isNotEmpty()) row("result", adminText("workflows.lastTestRun"), flowRun(test.status))
    }

    private fun describe(step: AutoStep): String {
        val name = sources.name(step)
        val kind = if (name == null || name == step.label) sources.word(step.type) else name
        val status = test.step(step.id)?.let { AutoLines(session).flowStepStatus(it["status"].text) }
        return Auto.joined(kind.takeIf { it != step.label }, status)
    }

    // MARK: The canvas

    override fun select(id: String?) {
        panel = null
        model.unreadable = false
        model.selected = id
    }

    override fun selectLink(id: String) {
        panel = Panel.Link(id)
    }

    override fun move(id: String, position: Offset) =
        model.editStep(id) { it.copy(x = position.x.toDouble(), y = position.y.toDouble()) }

    override fun center(position: Offset) {
        model.center = position
    }

    override fun connect(id: String, port: String?, target: String?) {
        val existing = edges.firstOrNull { it.from == id && it.port == port }
        if (existing == null && target != null && model.connect(AutoEdge(id, target, port))) return select(null)
        model.selected = null
        panel = if (existing != null) Panel.Link(existing.id) else Panel.Connect(id, port)
    }

    // MARK: Over the screen

    private val close: () -> Unit = { select(null) }

    fun sheet(): AutoSheet? {
        when (val shown = panel) {
            is Panel.Link -> return linkSheet(shown.id)
            is Panel.Connect -> return connectSheet(shown)
            is Panel.Add -> return addSheet(shown.after)
            null -> Unit
        }
        val step = model.step ?: return null
        return AutoSheet(session.adminText("workflows.stepSettings"), close = close) {
            key(step.id) {
                AutoStepInspector(session, model, sources, step, test.step(step.id), test.samples) {
                    outputs(this, step)
                }
            }
        }
    }

    private fun cancel(lines: AutoLines) = lines.button("close", lines.adminText("common.cancel"), run = close)

    private fun named(id: String): String? = steps.firstOrNull { it.id == id }?.label

    private fun linkSheet(id: String): AutoSheet? {
        val edge = edges.firstOrNull { it.id == id } ?: return null
        val title = session.adminText("workflows.removeConnection")
        return session.autoSheet(title, close = close) {
            row("edge", Auto.joined(named(edge.from), named(edge.target), separator = " → "))
            button("disconnect", title, danger = true) {
                model.disconnect(edge.id)
                close()
            }
            cancel(this)
        }
    }

    private fun connectSheet(source: Panel.Connect): AutoSheet? {
        val from = steps.firstOrNull { it.id == source.from } ?: return null
        val targets = steps.filter {
            it.type != "trigger" && AutoSteps.allows(AutoEdge(from.id, it.id, source.port), edges)
        }
        return session.autoSheet(session.adminText("workflows.connectFrom", "node" to from.label), close = close) {
            for (target in targets) {
                row("to-" + target.id, target.label, describe(target)) { connect(from.id, source.port, target.id) }
            }
            button("after", adminText("workflows.addStepAfter", "node" to from.label)) {
                panel = Panel.Add(from.id to source.port)
            }
            cancel(this)
        }
    }

    private fun addSheet(after: Pair<String, String?>?): AutoSheet {
        val previous = after?.takeIf { (id) -> steps.any { it.id == id } }
        return session.autoSheet(session.adminText("workflows.addStep"), close = close) {
            for (group in sources.groups) {
                if (previous != null && group.id == "trigger") continue
                heading("group-" + group.id, group.label, group.empty.takeIf { group.sources.isEmpty() })
                group.sources.forEachIndexed { index, source ->
                    row(group.id + "-$index-" + source.id, source.label,
                        source.detail.takeIf { it != source.label }) {
                        panel = null
                        model.add(source, previous)
                    }
                }
                if (group.id == "agents") {
                    button("new-agent", adminText("workflows.newAgent")) {
                        close()
                        session.open("/admin/agents/new")
                    }
                }
            }
            cancel(this)
        }
    }

    /** Where each way out of the step leads. */
    private fun outputs(lines: AutoLines, step: AutoStep): Unit = with(lines) {
        val ports: List<Pair<String?, String>> = if (step.type != "classifier") listOf(null to step.label) else {
            AutoClassifier.outcomes(session, step.config).filter { !it.stops }.map { it.id to it.name }
        }
        for ((port, name) in ports) {
            val target = edges.firstOrNull { it.from == step.id && it.port == port }?.let { named(it.target) }
            row("link-" + (port ?: "out"), adminText("workflows.connectFrom", "node" to name),
                target?.let { it + " · " + adminText("workflows.removeConnection") }) { connect(step.id, port, null) }
        }
    }
}
