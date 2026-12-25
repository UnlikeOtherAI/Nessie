package works.nessie.chat

/**
 * Reading and changing a version 2 graph. It stays the JSON the server keeps, so nothing this phone does not know is
 * lost (`graph-v2.ts`, `WorkflowDiagramEditor.tsx`, `WorkflowUnitInspector.tsx`).
 */
internal object AutoPlanGraph {
    val FIELDS: List<String> = listOf(
        "ticket" to listOf(
            "id", "title", "priority", "detail", "comments", "board", "column", "columns", "type", "epic", "labels",
            "checklist", "evals", "attachments", "documents", "dependencies", "workUnits", "sessions", "pullRequests",
            "revision", "observedAt"),
        "current" to listOf("workUnit", "session", "repository", "branch", "pullRequest", "headSha", "staging"),
        "trigger" to listOf(
            "kind", "provider", "projectId", "boardId", "repository", "action", "agentId", "userId", "role",
            "columnId", "cron", "issueId", "fingerprint", "dedupKey", "headSha", "regression", "message", "payload"),
        "run" to listOf("id", "workflowRevision", "loops"),
    ).flatMap { (root, keys) -> keys.map { "$root.$it" } }

    /** What a classifier may read, in bytes. */
    const val SOURCE_LIMIT = 24 * 1024

    fun node(graph: AutoValue, id: String?): AutoValue? = graph["nodes"].items.firstOrNull { it.id == id }

    fun monitor(graph: AutoValue, id: String?): AutoValue? = graph["monitors"].items.firstOrNull { it.id == id }

    /** One entry of a list of the graph, changed. */
    fun editing(graph: AutoValue, list: String, id: String, change: (AutoValue) -> AutoValue): AutoValue =
        graph.setting(list, graph[list].items.map { if (it.id == id) change(it) else it })

    fun filtering(graph: AutoValue, list: String, keep: (AutoValue) -> Boolean): AutoValue =
        graph.setting(list, graph[list].items.filter(keep))

    /** JSON on one line, as a person would write it: `org.json` escapes every slash. */
    fun compact(value: AutoValue): String = value.wire.toString().replace("\\/", "/")

    // MARK: Order

    /** The steps in the order they can run, or null when they go in a circle. */
    fun order(ids: List<String>, edges: List<AutoValue>): List<String>? {
        val incoming = ids.associateWith { 0 }.toMutableMap()
        if (incoming.size != ids.size) return null
        val children = mutableMapOf<String, MutableList<String>>()
        for (edge in edges) {
            val from = edge["from"].text
            val target = edge["to"].text
            val count = incoming[target]
            if (from !in incoming || count == null) return null
            incoming[target] = count + 1
            children.getOrPut(from) { mutableListOf() } += target
        }
        val order = ids.filter { incoming[it] == 0 }.toMutableList()
        var at = 0
        while (at < order.size) {
            for (child in children[order[at]].orEmpty()) {
                val left = (incoming[child] ?: 0) - 1
                incoming[child] = left
                if (left == 0) order += child
            }
            at += 1
        }
        return order.takeIf { it.size == ids.size }
    }

    // MARK: On the canvas

    private fun options(entries: List<Pair<String, String>>): AutoValue =
        autoObject("kind" to "choice", "options" to entries.map { mapOf("id" to it.first, "label" to it.second) })

    /** A card's looks. Anything that can end more ways than one is drawn with a way out for each. */
    private fun card(session: AdminSession, node: AutoValue): Pair<String, AutoValue> {
        val plain = autoObject()
        return when (node["type"].text) {
            "trigger" -> "trigger" to plain
            "agent", "t3_session" -> "agent" to plain
            "classify" -> "classifier" to if (node["config"]["optionsFrom"].text.isEmpty()) node["config"] else {
                options(listOf(
                    "selected" to session.adminText("workflows.editorV2.selected"),
                    "unsure" to session.adminText("workflows.v2.unsure")))
            }
            "gate" -> {
                val all = node["cases"].items.map { it["outcome"].text } + node["defaultOutcome"].text
                "classifier" to options(all.distinct().map { it to it })
            }
            "human_approval" -> "classifier" to options(listOf("approved", "changes").map { it to it })
            else -> "tool" to plain
        }
    }

    private fun position(graph: AutoValue, id: String, x: Int, y: Int): Pair<Double, Double> {
        val saved = graph["layout"][id]
        val left = saved["x"].number
        val top = saved["y"].number
        return if (left == null || top == null) x.toDouble() to y.toDouble() else left to top
    }

    fun returning(loop: AutoValue): String = "return:" + loop["loopId"].text

    fun cards(session: AdminSession, graph: AutoValue): List<AutoStep> {
        val nodes = graph["nodes"].items
        val edges = graph["edges"].items
        val levels = mutableMapOf<String, Int>()
        val rows = mutableMapOf<Int, Int>()
        val cards = mutableListOf<AutoStep>()
        // A graph that goes in a circle is still shown, so it can be mended.
        for (id in order(nodes.map { it.id }, edges) ?: nodes.map { it.id }.distinct()) {
            val node = AutoPlanGraph.node(graph, id) ?: continue
            val depth = edges.filter { it["to"].text == id }.maxOfOrNull { 1 + (levels[it["from"].text] ?: 0) } ?: 0
            levels[id] = depth
            val row = rows[depth] ?: 0
            rows[depth] = row + 1
            val (x, y) = position(graph, id, depth * 288, row * 180)
            val (type, config) = card(session, node)
            cards += AutoStep(id, node["title"].text, config, id, type, x, y)
        }
        graph["monitors"].items.forEachIndexed { index, monitor ->
            val (x, y) = position(graph, monitor.id, index * 288, -144)
            cards += AutoStep(monitor.id, monitor["title"].text, autoObject(), monitor.id, "agent", x, y)
        }
        return cards
    }

    fun connections(graph: AutoValue): List<AutoEdge> {
        val edges = graph["edges"].items.map {
            AutoEdge(it["from"].text, it["to"].text, Auto.filled(it["outcome"].text), it.id)
        }
        val watches = graph["monitors"].items.flatMap { monitor ->
            monitor["watches"].strings.map { AutoEdge(monitor.id, it, id = monitor.id + ":" + it) }
        }
        val loops = graph["loops"].items.map {
            AutoEdge(it["returnFromNodeId"].text, it["entryNodeId"].text, id = returning(it))
        }
        return edges + watches + loops
    }

    // MARK: Changing

    fun placed(graph: AutoValue, id: String, x: Double, y: Double): AutoValue =
        graph.setting("layout", graph["layout"].setting(id, autoObject("x" to x, "y" to y)))

    /** A connection, a return path or a watch, by the id the canvas draws it under. */
    fun disconnected(graph: AutoValue, key: String): AutoValue {
        val next = filtering(filtering(graph, "edges") { it.id != key }, "loops") { returning(it) != key }
        val monitors = next["monitors"].items.map { monitor ->
            monitor.setting("watches", monitor["watches"].items.filter { monitor.id + ":" + it.text != key })
        }
        return next.setting("monitors", monitors.filter { !it["watches"].isEmpty })
    }

    /** The graph without a step or a watcher, and without every mention of it. */
    fun without(graph: AutoValue, id: String): AutoValue {
        fun kept(list: AutoValue) = list.items.filter { it.text != id }
        var next = filtering(graph, "nodes") { it.id != id }
        next = filtering(next, "edges") { it["from"].text != id && it["to"].text != id }
        next = filtering(next, "loops") { loop ->
            listOf("entryNodeId", "returnFromNodeId", "exhaustedGateNodeId").none { loop[it].text == id }
        }
        next = next.setting("loops", next["loops"].items.map {
            it.setting("invalidateNodesOnReturn", kept(it["invalidateNodesOnReturn"]))
        })
        next = next.setting("nodes", next["nodes"].items.map { node ->
            val plan = node["modelPlan"]
            val rails = plan["guardRails"]
            when {
                node["type"].text == "board_action" && node["fromStepId"].text == id ->
                    node.setting("fromStepId", null)
                plan.isNull -> node
                else -> node.setting("modelPlan", plan.setting("guardRails",
                    rails.setting("crossFamilyAgainstStepIds", kept(rails["crossFamilyAgainstStepIds"]))))
            }
        })
        val monitors = next["monitors"].items.map { it.setting("watches", kept(it["watches"])) }
        next = next.setting("monitors", monitors.filter { it.id != id && !it["watches"].isEmpty })
        if (next["layout"].isNull) return next
        val visible = (next["nodes"].items + next["monitors"].items).map { it.id }.toSet()
        return next.setting("layout", next["layout"].fields.filterKeys { it in visible })
    }

    // MARK: Work units

    /** A ticket plan's work units, drawn as steps that wait for each other. */
    fun units(session: AdminSession, plan: AutoValue): AutoValue {
        val nodes = plan["workUnits"].items.map { unit ->
            val title = Auto.joined(unit["repository"].text, unit["branch"].text)
            autoObject(
                "type" to "t3_session", "id" to unit.id, "access" to "writer", "prompt" to "",
                "title" to title.ifEmpty { session.adminText("workflows.v2.workUnit") })
        }
        val edges = plan["dependencies"].items.map { it.setting("id", it["from"].text + "_" + it["to"].text) }
        val graph = autoObject(
            "schemaVersion" to 2, "monitors" to emptyList<Any>(), "loops" to emptyList<Any>(), "nodes" to nodes,
            "edges" to edges)
        return if (plan["unitLayout"].isNull) graph else graph.setting("layout", plan["unitLayout"])
    }

    /** The plan with its work units as [graph] now has them. */
    fun plan(plan: AutoValue, graph: AutoValue): AutoValue {
        val known = plan["workUnits"].items
        val units = graph["nodes"].items.map { node ->
            known.firstOrNull { it.id == node.id }
                ?: autoObject("id" to node.id, "repository" to "", "branch" to "", "workspace" to "")
        }
        val dependencies = graph["edges"].items.map { edge ->
            autoObject(
                "from" to edge["from"], "to" to edge["to"],
                "requiredState" to edge["requiredState"].text.ifEmpty { "completed" })
        }
        return plan.patched(mapOf(
            "unitLayout" to graph["layout"].takeUnless { it.isNull }, "workUnits" to units,
            "dependencies" to dependencies))
    }
}
