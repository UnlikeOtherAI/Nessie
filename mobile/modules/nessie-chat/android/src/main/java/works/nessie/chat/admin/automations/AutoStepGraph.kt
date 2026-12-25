package works.nessie.chat

import android.content.Context

private const val COLUMN = AutoStep.WIDTH + AutoStep.GAP_X

/**
 * A workflow as its canvas holds it, read from the saved template and written back to it (`template-parsing.ts`,
 * `graph-serialization.ts`, `validate-nodes.ts`).
 */
internal data class AutoStepGraph(
    val steps: List<AutoStep> = emptyList(),
    val edges: List<AutoEdge> = emptyList(),
    /** Steps this canvas cannot draw, kept as they are. */
    val kept: List<AutoValue> = emptyList(),
    /** The order the template was loaded in. */
    val order: List<String> = emptyList(),
) {
    // MARK: Writing

    /** The first thing that would be refused, and at which step. */
    private fun check(session: AdminSession) {
        val work = steps.filter { it.type != "trigger" }
        if (work.isEmpty() && kept.isEmpty()) {
            throw AutoCanvasRefusal(session.adminText("workflows.testRunNeedsStep"))
        }
        for (step in work) {
            val problem = when (step.type) {
                "transform" -> {
                    val expression = step.config["expression"].text.trim()
                    if (expression.isEmpty()) session.adminText("workflows.expressionRequired")
                    else AutoJMESPath.problem(session, expression)
                }
                "classifier" -> AutoClassifier.problems(step.config).firstOrNull()
                    ?.let { AutoClassifier.problem(session, it) }
                else -> null
            }
            if (problem != null) throw AutoCanvasRefusal(step.label + ": " + problem, step.id)
        }
    }

    fun body(session: AdminSession, name: String): AutoValue {
        check(session)
        return autoObject(
            "graph" to autoObject("steps" to written(session)), "name" to name, "triggers" to triggers())
    }

    private fun written(session: AdminSession): List<AutoValue> {
        val work = steps.filter { it.type != "trigger" }
        val known = steps.map { it.id }.toSet()
        val drawn = edges.filter { it.from in known && it.target in known }
        val loose = work.firstOrNull { step ->
            step.id !in order && drawn.none { it.from == step.id || it.target == step.id }
        }
        if (loose != null && work.size > 1) {
            throw AutoCanvasRefusal(
                session.adminText("workflows.canvasError.disconnectedNamed", "name" to loose.label), loose.id)
        }
        val run = try {
            AutoSteps.run(session, work, drawn)
        } catch (refusal: AutoCanvasRefusal) {
            // A loaded sequence nobody has wired keeps the order it was saved in.
            if (drawn.isNotEmpty() || work.any { it.id !in order }) throw refusal
            AutoSteps.Run(work.sortedBy { order.indexOf(it.id) }, emptyMap())
        }
        return spliced(run.steps.map { written(it, run.branches[it.id]) })
    }

    /** A step this canvas cannot draw goes back right after the step it followed. */
    private fun spliced(steps: List<AutoValue>): List<AutoValue> {
        val known = steps.map { it.id }.toSet()
        val after = mutableMapOf<String, MutableList<AutoValue>>()
        var anchor = ""
        for (id in order) {
            if (id in known) anchor = id
            else kept.firstOrNull { it.id == id }?.let { after.getOrPut(anchor) { mutableListOf() } += it }
        }
        return after[""].orEmpty() + steps.flatMap { listOf(it) + after[it.id].orEmpty() }
    }

    private fun written(step: AutoStep, branch: AutoValue?): AutoValue {
        val runs = when (step.type) {
            "agent" -> "agent_task"
            "tool" -> "tool_call"
            "classifier" -> "classify"
            else -> step.type
        }
        val named = when (step.type) {
            "agent" -> "agentId"
            "tool" -> "toolName"
            "classifier" -> null
            else -> "type"
        }
        val config = if (named == null || step.config[named].text.isNotBlank()) step.config
            else step.config.setting(named, step.source)
        val designer = autoObject("config" to config, "outgoingNodeIds" to targets(step), "position" to place(step),
            "sourceId" to step.source).setting("meta", step.meta)
        return autoObject("id" to step.id, "input" to config.setting("workflowDesigner", designer),
            "title" to step.label, "type" to runs).setting("branch", branch).setting("when", step.condition)
    }

    private fun targets(step: AutoStep): List<String> = edges.filter { it.from == step.id }.map { it.target }

    private fun place(step: AutoStep): AutoValue = autoObject("x" to Math.round(step.x), "y" to Math.round(step.y))

    private fun triggers(): List<AutoValue> = steps.filter { it.type == "trigger" }.map { step ->
        autoObject(
            "config" to autoObject(), "id" to step.id, "name" to step.label, "position" to place(step),
            "sourceId" to step.source, "targetNodeIds" to targets(step), "title" to step.label,
            "type" to step.source).setting("meta", step.meta)
    }

    companion object {
        val TRIGGER_TYPES = listOf("event", "interval", "manual", "scheduled", "webhook")

        fun triggerWord(session: AdminSession, type: String): String =
            AutoLines(session).word(Auto.adminKey("workflows.triggerType." + type), type)

        fun read(session: AdminSession, graph: AutoValue, triggers: AutoValue): AutoStepGraph =
            AutoStepReader(session, graph["steps"].items, triggers).graph()
    }
}

/** Reads a saved template onto the canvas. */
private class AutoStepReader(
    private val session: AdminSession, private val saved: List<AutoValue>, private val triggers: AutoValue,
) {
    private fun type(step: AutoValue): String? = when (val type = step["type"].text) {
        "agent", "agent_task" -> "agent"
        "tool", "tool_call" -> "tool"
        "transform", "trigger" -> type
        "classify" -> "classifier"
        else -> null
    }

    private fun position(value: AutoValue): Pair<Double, Double>? {
        val x = value["x"].number
        val y = value["y"].number
        return if (x == null || y == null) null else x to y
    }

    private fun place(step: AutoValue) = position(step["input"]["workflowDesigner"]["position"])

    fun graph(): AutoStepGraph {
        var next = 0.0 to 0.0
        val drawable = mutableListOf<AutoStep>()
        for (step in saved) {
            val type = type(step) ?: continue
            // A step without a place of its own follows the one before it.
            val place = place(step) ?: next
            next = place.first + COLUMN to place.second
            drawable += step(step, type, place)
        }
        val forks = saved.any { it["type"].text == "classify" }
        val edges = if (forks) tree(drawable.map { it.id }.toSet()) else drawn(drawable)
        val steps = if (forks && saved.all { place(it) == null }) AutoSteps.laidOut(drawable, edges) else drawable
        val named = triggers.items.filter { kind(it).isNotEmpty() }.map { it to it.id.ifEmpty { Auto.uuid() } }
        val all = steps + markers(named, steps)
        val known = all.map { it.id }.toSet()
        val started = named.flatMap { (marker, id) ->
            marker["targetNodeIds"].strings.filter { it in known }.map { AutoEdge(id, it) }
        }
        return AutoStepGraph(all, edges + started, saved.filter { type(it) == null }, saved.map { it.id })
    }

    private fun step(saved: AutoValue, type: String, place: Pair<Double, Double>): AutoStep {
        val designer = saved["input"]["workflowDesigner"]
        val input = saved["input"].setting("workflowDesigner", null)
        val config = if (input.isEmpty) AutoValue.of(designer["config"].fields) else input
        val usual = when (type) {
            "agent" -> config["agentId"].text.ifEmpty { saved.id }
            "tool" -> config["toolName"].text.ifEmpty { saved.id }
            "transform" -> "transform"
            "classifier" -> "classify"
            else -> saved.id
        }
        return AutoStep(saved.id, saved["title"].text.trim().ifEmpty { session.adminText("workflows.untitledNode") },
            config, designer["sourceId"].text.ifEmpty { usual }, type, place.first, place.second,
            Auto.filled(designer["meta"].text), Auto.filled(saved["when"].text))
    }

    /** A classifier's paths come from the steps themselves, the facts the runner uses, never from the layout. */
    private fun tree(known: Set<String>): List<AutoEdge> {
        val last = mutableMapOf<Pair<String, String>, String>()
        val edges = mutableListOf<AutoEdge>()
        for (step in saved) {
            if (step.id !in known) continue
            val parent = step["branch"]["step"].text
            val outcome = step["branch"]["outcome"].text
            val path = if (parent.isEmpty() || outcome.isEmpty()) "" to "" else parent to outcome
            val previous = last[path]
            if (previous != null) edges += AutoEdge(previous, step.id)
            else if (path.first in known) edges += AutoEdge(path.first, step.id, path.second)
            last[path] = step.id
        }
        return edges
    }

    /** What the author drew, and the saved sequence wherever nothing was drawn. */
    private fun drawn(steps: List<AutoStep>): List<AutoEdge> {
        val known = steps.map { it.id }.toSet()
        val edges = saved.filter { it.id in known }.flatMap { step ->
            step["input"]["workflowDesigner"]["outgoingNodeIds"].strings.filter { it in known }
                .map { AutoEdge(step.id, it) }
        }
        val leaving = edges.map { it.from }.toSet()
        val entering = edges.map { it.target }.toSet()
        return edges + steps.zipWithNext()
            .filter { (step, next) -> step.id !in leaving && next.id !in entering }
            .map { (step, next) -> AutoEdge(step.id, next.id) }
    }

    private fun kind(trigger: AutoValue): String =
        trigger["type"].text.ifEmpty { trigger["sourceId"].text }.ifEmpty { trigger["config"]["type"].text }

    /** Triggers are labelled entries: their schedules live with the installation. */
    private fun markers(named: List<Pair<AutoValue, String>>, steps: List<AutoStep>): List<AutoStep> {
        val rows = mutableMapOf<String, Int>()
        return named.map { (trigger, id) ->
            val type = kind(trigger)
            val place = position(trigger["position"]) ?: run {
                val targets = trigger["targetNodeIds"].strings
                val target = steps.firstOrNull { it.id in targets } ?: steps.firstOrNull()
                val row = rows[target?.id.orEmpty()] ?: 0
                rows[target?.id.orEmpty()] = row + 1
                (target?.x ?: COLUMN) - COLUMN to (target?.y ?: 0.0) + row * (AutoStep.BASE + AutoStep.GAP_Y)
            }
            var config = AutoValue.of(trigger["config"].fields)
            for (key in listOf("description", "nextRunAt", "enabled")) {
                if (!trigger[key].isNull) config = config.setting(key, trigger[key])
            }
            val word = if (type in AutoStepGraph.TRIGGER_TYPES) AutoStepGraph.triggerWord(session, type)
                else session.adminText("workflows.untitledTrigger")
            val label = trigger["title"].text.trim().ifEmpty { trigger["name"].text.trim() }.ifEmpty { word }
            AutoStep(id, label, config.setting("type", type), trigger["sourceId"].text.ifEmpty { type }, "trigger",
                place.first, place.second, trigger["meta"].text.ifEmpty { type })
        }
    }
}

/** A workflow somebody has started and not created yet, kept on this phone for its own person and team. */
internal class AutoStepDraft(context: Context, session: AdminSession) {
    private val store =
        context.applicationContext.getSharedPreferences("nessie-workflow-designer", Context.MODE_PRIVATE)
    private val key = listOf("draft", session.page.route.origin, session.viewer.userId, session.viewer.organizationId,
        session.viewer.teamId).joinToString(":")

    fun load(): Pair<String, AutoStepGraph>? {
        val saved = store.getString(key, null)?.let { AutoValue.parse(it) } ?: return null
        val steps = saved["nodes"].items.filter { it.id.isNotEmpty() && it["type"].text in TYPES }.map { node ->
            AutoStep(node.id, node["label"].text, AutoValue.of(node["config"].fields),
                node["sourceId"].text.ifEmpty { node.id }, node["type"].text, node["x"].number ?: 0.0,
                node["y"].number ?: 0.0, Auto.filled(node["meta"].text))
        }
        val edges = saved["connections"].items
            .map { AutoEdge(it["fromNodeId"].text, it["toNodeId"].text, Auto.filled(it["fromPort"].text), it.id) }
            .filter { it.id.isNotEmpty() && it.from.isNotEmpty() && it.target.isNotEmpty() }
        return saved["workflowName"].text to AutoStepGraph(steps, edges)
    }

    fun store(name: String, graph: AutoStepGraph) {
        val nodes = graph.steps.map { step ->
            autoObject("id" to step.id, "label" to step.label, "config" to step.config, "sourceId" to step.source,
                "type" to step.type, "x" to step.x, "y" to step.y).setting("meta", step.meta)
        }
        val edges = graph.edges.map { edge ->
            autoObject("id" to edge.id, "fromNodeId" to edge.from, "toNodeId" to edge.target)
                .setting("fromPort", edge.port)
        }
        val draft = autoObject("workflowName" to name, "nodes" to nodes, "connections" to edges)
        store.edit().putString(key, draft.wire.toString()).apply()
    }

    fun clear() = store.edit().remove(key).apply()

    private companion object {
        val TYPES = listOf("agent", "classifier", "tool", "transform", "trigger")
    }
}
