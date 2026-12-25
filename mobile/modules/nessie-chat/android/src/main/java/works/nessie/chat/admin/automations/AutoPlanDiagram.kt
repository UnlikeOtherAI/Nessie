package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import works.nessie.ui.NessieTone

/** A version 2 graph on the canvas, or a ticket's work units (`WorkflowDiagram.tsx`). */
@Composable
internal fun AutoPlanDiagram(
    session: AdminSession, model: AutoPlanModel,
    /** What the screen around the canvas shows over it. */
    over: AutoSheet?, head: AutoLines.() -> Unit, tail: AutoLines.() -> Unit,
) {
    val page = remember(model) { AutoPlanPage(session, model) }
    AutoScreen(session, session.adminText("workflows.workflows"), over ?: page.sheet()) {
        head()
        page.lines(this)
        tail()
    }
}

private class AutoPlanPage(private val session: AdminSession, private val model: AutoPlanModel) : AutoCanvasActions {
    private class Origin(val id: String, val outcome: String?)

    private var selected by mutableStateOf<String?>(null)
    private var origin by mutableStateOf<Origin?>(null)
    private var link by mutableStateOf<String?>(null)
    private var adding by mutableStateOf(false)
    private var circular by mutableStateOf(false)
    private var required by mutableStateOf("completed")
    private var middle = Offset.Zero

    private val graph: AutoValue get() = model.diagram
    private val units: Boolean get() = model.units != null
    private val nodes: List<AutoValue> get() = graph["nodes"].items
    private val full: Boolean get() = units && nodes.size >= 64
    private val cards: List<AutoStep> by derivedStateOf { AutoPlanGraph.cards(session, model.diagram) }
    private val edges: List<AutoEdge> by derivedStateOf { AutoPlanGraph.connections(model.diagram) }

    // MARK: Words

    private fun describe(card: AutoStep): String {
        val node = AutoPlanGraph.node(graph, card.id)
            ?: return session.adminText("workflows.v2.monitor_progress")
        return if (units) session.adminText("workflows.v2.workUnit") else model.starters.kindWord(node["type"].text)
    }

    private fun title(edge: AutoEdge): String {
        fun name(id: String) = cards.firstOrNull { it.id == id }?.label
        return Auto.joined(name(edge.from), edge.port, name(edge.target), separator = " → ")
    }

    private fun state(edge: AutoEdge): String {
        if (edge.id.startsWith("return:")) return session.adminText("workflows.mobile.loop")
        if (AutoPlanGraph.monitor(graph, edge.from) != null) return session.adminText("workflows.v2.watches")
        val saved = graph["edges"].items.firstOrNull { it.id == edge.id }?.get("requiredState")?.text
        return model.starters.kindWord("state_" + (Auto.filled(saved) ?: "completed"))
    }

    private fun states(): List<Pair<String, String>> = listOf("completed", "approved", "merged", "deployed").map {
        it to model.starters.kindWord("state_$it")
    }

    // MARK: The screen

    fun lines(lines: AutoLines): Unit = with(lines) {
        custom("canvas") {
            AutoCanvas(session, cards, edges, this@AutoPlanPage, selected, link, model.locked,
                graph["monitors"].items.map { it.id }.toSet()) { describe(it) }
        }
        failure(this)
        if (!model.locked) {
            val label = if (units) "+ " + adminText("workflows.v2.workUnit") else adminText("workflows.addStep")
            button("add", label, disabled = full) { if (units) add("t3_session") else adding = true }
        }
        for (card in cards) row("step-" + card.id, card.label, describe(card)) { select(card.id) }
        for (edge in edges) row("edge-" + edge.id, title(edge), state(edge)) { selectLink(edge.id) }
    }

    private fun failure(lines: AutoLines) {
        if (circular) lines.notice("cycle", session.adminText("workflows.v2.cycle"), NessieTone.Danger)
    }

    private val close: () -> Unit = {
        selected = null
        adding = false
        link = null
        origin = null
        required = "completed"
        circular = false
    }

    // MARK: The canvas

    override fun select(id: String?) {
        close()
        selected = id
    }

    override fun selectLink(id: String) {
        close()
        link = id
    }

    override fun move(id: String, position: Offset) =
        model.change(AutoPlanGraph.placed(graph, id, position.x.toDouble(), position.y.toDouble()))

    override fun center(position: Offset) {
        middle = position
    }

    override fun connect(id: String, port: String?, target: String?) {
        if (target != null) {
            join(id, target, "completed", port)
            return
        }
        origin = Origin(id, port)
        selected = null
        link = null
    }

    // MARK: Changing it

    private fun join(from: String, target: String, state: String, outcome: String? = null): Boolean {
        val known = nodes.any { it.id == target && it["type"].text != "trigger" }
        if (model.locked || !known || AutoPlanGraph.node(graph, from) == null) return false
        if (units && joined(from, target)) return false
        val edge = autoObject("id" to Auto.uuid(), "from" to from, "to" to target, "requiredState" to state)
            .setting("outcome", outcome)
        val next = graph["edges"].items + edge
        if (AutoPlanGraph.order(nodes.map { it.id }, next) == null) {
            circular = true
            return false
        }
        model.change(graph.setting("edges", next))
        circular = false
        origin = null
        return true
    }

    private fun joined(from: String, target: String): Boolean =
        graph["edges"].items.any { it["from"].text == from && it["to"].text == target }

    private fun add(kind: String) {
        if (model.locked || full) return
        val fresh = model.starters.step(kind)
        val node = if (units) fresh.setting("id", Auto.uuid()) else fresh
        val (x, y) = AutoSteps.place(middle, cards, kind)
        model.change(AutoPlanGraph.placed(graph.setting("nodes", nodes + node), node.id, x, y))
        select(node.id)
    }

    private fun watch(id: String) {
        val monitor = AutoPlanStarters.monitor(Auto.uuid(), session.adminText("workflows.v2.monitor_progress"), id)
        model.change(graph.setting("monitors", graph["monitors"].items + monitor))
        select(monitor.id)
    }

    // MARK: Over the canvas

    private fun done(lines: AutoLines) = lines.button("close", session.adminText("common.close"), run = close)

    fun sheet(): AutoSheet? {
        edges.firstOrNull { it.id == link }?.let { return linkSheet(it) }
        if (adding && !model.locked) {
            return session.autoSheet(session.adminText("workflows.addStep"), close = close) {
                for (kind in AutoPlanStarters.KINDS) {
                    row(kind, model.starters.kindWord(kind)) {
                        adding = false
                        add(kind)
                    }
                }
                done(this)
            }
        }
        val from = origin
        if (from != null && !model.locked) return originSheet(from)
        val card = cards.firstOrNull { it.id == selected } ?: return null
        val settings = session.adminText("workflows.stepSettings")
        if (model.locked) {
            return session.autoSheet(card.label.ifEmpty { settings }, close = close) {
                for (edge in edges) {
                    if (edge.from == card.id || edge.target == card.id) row(edge.id, title(edge), state(edge))
                }
                done(this)
            }
        }
        val foot: AutoLines.() -> Unit = {
            failure(this)
            controls(this, card)
        }
        val node = AutoPlanGraph.node(graph, card.id)
        val monitor = AutoPlanGraph.monitor(graph, card.id)
        // The title names the sheet, so it cannot be a name that is being typed in it.
        return when {
            node != null && !units -> AutoSheet(settings, close = close) {
                key(card.id) { AutoPlanInspector(session, model, node, foot) }
            }
            monitor != null -> session.autoSheet(card.label.ifEmpty { settings }, close = close) {
                watcher(this, monitor)
                foot()
            }
            else -> session.autoSheet(session.adminText("workflows.v2.workUnit"), close = close) {
                unit(this, card.id)
                foot()
            }
        }
    }

    private fun linkSheet(edge: AutoEdge): AutoSheet =
        session.autoSheet(session.adminText("workflows.v2.waits"), close = close) {
            row(edge.id, title(edge), state(edge))
            if (!model.locked) {
                button("disconnect", adminText("workflows.removeConnection"), danger = true) {
                    model.change(AutoPlanGraph.disconnected(graph, edge.id))
                    close()
                }
            }
            done(this)
        }

    private fun originSheet(from: Origin): AutoSheet {
        val name = cards.firstOrNull { it.id == from.id }?.label.orEmpty()
        val targets = nodes.filter {
            it["type"].text != "trigger" && it.id != from.id && !(units && joined(from.id, it.id))
        }
        return session.autoSheet(session.adminText("workflows.connectFrom", "node" to name), close = close) {
            failure(this)
            for (node in targets) {
                row(node.id, node["title"].text) { if (join(from.id, node.id, "completed", from.outcome)) close() }
            }
            done(this)
        }
    }

    /** What can be done to any chosen card: watch it, connect it both ways, take it off. */
    private fun controls(lines: AutoLines, card: AutoStep): Unit = with(lines) {
        val node = AutoPlanGraph.node(graph, card.id)
        if (node != null) {
            if (!units) {
                button("monitor", "+ " + adminText("workflows.v2.monitor_progress")) { watch(node.id) }
            }
            if (node["type"].text != "trigger") waits(this, node)
            val ports: List<Pair<String?, String>> = if (card.type != "classifier") listOf(null to card.label) else {
                AutoClassifier.outcomes(session, card.config).filter { !it.stops }.map { it.id to it.name }
            }
            for ((port, name) in ports) {
                button("port-" + (port ?: "out"), adminText("workflows.connectFrom", "node" to name)) {
                    connect(card.id, port, null)
                }
            }
        }
        val label = if (node == null || units) adminText("workflows.v2.remove") else adminText("workflows.removeStep")
        button("remove", label, danger = true) {
            model.change(AutoPlanGraph.without(graph, card.id))
            close()
        }
        done(this)
    }

    private fun waits(lines: AutoLines, node: AutoValue): Unit = with(lines) {
        if (!units) {
            select("required", adminText("workflows.v2.requiredState"), required, states()) { required = it }
        }
        val eligible = nodes.filter { it.id != node.id && !(units && joined(it.id, node.id)) }
        if (eligible.isEmpty()) return@with
        val label = adminText("workflows.v2.waits")
        select("waits", label, "", listOf("" to label) + eligible.map { it.id to it["title"].text }) {
            if (it.isNotEmpty()) join(it, node.id, if (units) "completed" else required)
        }
    }

    // MARK: A watcher

    private fun watcher(lines: AutoLines, monitor: AutoValue): Unit = with(lines) {
        val patch = { key: String, value: Any? ->
            model.change(AutoPlanGraph.editing(graph, "monitors", monitor.id) { it.setting(key, value) })
        }
        val limits = listOf(
            Triple("intervalSeconds", 60L, 86_400L), Triple("tailMessages", 3L, 5L),
            Triple("maxCharsPerMessage", 50L, 1000L), Triple("afterPosition", 0L, 9_007_199_254_740_991L))
        for ((key, low, high) in limits) {
            wholeNumber(key, model.starters.kindWord(key), monitor[key], "$low – $high") { patch(key, it) }
        }
        heading("watches", adminText("workflows.v2.watches"))
        val watches = monitor["watches"].strings
        for (node in nodes) {
            val on = node.id in watches
            toggle("watch-" + node.id, node["title"].text, on) {
                patch("watches", Auto.toggled(watches, node.id, !on))
            }
        }
    }

    // MARK: A work unit

    private fun unit(lines: AutoLines, id: String): Unit = with(lines) {
        val plan = model.units ?: return@with
        val unit = plan["workUnits"].items.firstOrNull { it.id == id } ?: return@with
        for (key in listOf("repository", "branch", "workspace")) {
            field("unit-$key", model.starters.kindWord(key), unit[key].text, verbatim = true) { text ->
                model.plan = AutoPlanGraph.editing(plan, "workUnits", id) { it.setting(key, text) }
            }
        }
        for (edge in plan["dependencies"].items) {
            if (edge["to"].text != id) continue
            val from = edge["from"].text
            val branch = plan["workUnits"].items.firstOrNull { it.id == from }?.get("branch")?.text.orEmpty()
            val label = branch.ifEmpty { from }
            select("state-$from", label + " · " + adminText("workflows.v2.requiredState"),
                edge["requiredState"].text, states()) { state ->
                model.plan = plan.setting("dependencies", plan["dependencies"].items.map {
                    if (it == edge) it.setting("requiredState", state) else it
                })
            }
            button("remove-$from", adminText("workflows.v2.remove") + " · " + label) {
                model.plan = AutoPlanGraph.filtering(plan, "dependencies") { it != edge }
            }
        }
    }
}

/** A whole number somebody types. Empty takes the setting away; anything else that is no number is not taken. */
internal fun AutoLines.wholeNumber(
    id: String, label: String, value: AutoValue, detail: String? = null, change: (Long?) -> Unit,
) {
    val number = value.number
    val shown = if (number == null) "" else if (number % 1.0 == 0.0) number.toLong().toString() else number.toString()
    field(id, label, shown, detail = detail, verbatim = true) { text ->
        val typed = text.toLongOrNull()
        if (text.isEmpty() || typed != null) change(typed)
    }
}
