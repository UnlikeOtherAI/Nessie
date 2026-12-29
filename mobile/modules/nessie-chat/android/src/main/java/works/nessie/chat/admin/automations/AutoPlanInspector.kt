package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember

/** The settings of one version 2 step (`WorkflowV2Inspector.tsx`), and under them what can be done to its card. */
@Composable
internal fun AutoPlanInspector(
    session: AdminSession, model: AutoPlanModel, node: AutoValue, tail: AutoLines.() -> Unit,
) {
    val entities = remember { AutoPlanEntities(session) }
    val wants = AutoPlanStep(node).wants
    AutoLoad(wants) { entities.load(wants) }
    AutoLoad(entities.project) { entities.loadBoards() }
    AutoItems(session.autoLines {
        AutoPlanInspectorLines(this, model, entities, node).all()
        tail()
    })
}

/** What kind of step it is, and so what it can name. */
private class AutoPlanStep(node: AutoValue) {
    val type = node["type"].text
    private val fires = if (type == "trigger") node["trigger"]["kind"].text else ""
    val prompts = type == "agent" || type == "t3_session"
    val creates = type == "board_action" && node["action"].text == "create_ticket"
    val assigned = fires == "ticket_assigned"
    val column = fires == "board_column_entered"
    private val grouping = node["tool"].text == "dev_thread_group" && node["args"]["action"].text == "group"

    val wants: Set<String> = buildSet {
        if (type == "agent" || creates || assigned) add("agents")
        if (assigned) add("people")
        if (column || creates) add("projects")
        if (grouping) add("groups")
    }
}

private class AutoPlanInspectorLines(
    private val lines: AutoLines, private val model: AutoPlanModel, private val entities: AutoPlanEntities,
    private val node: AutoValue,
) {
    private val step = AutoPlanStep(node)
    private val type = step.type
    private val trigger = node["trigger"]
    private val nodes: List<AutoValue> = model.graph["nodes"].items

    /** The columns of the ticket somebody loaded. */
    private val liveColumns: List<AutoValue> = model.preview["ticket"]["columns"].items

    // MARK: Changing it

    private fun patch(patch: AutoPatch) =
        model.change(AutoPlanGraph.editing(model.graph, "nodes", node.id) { it.patched(patch) })

    private fun patch(key: String, value: Any?) = patch(mapOf(key to value))

    private fun fires(key: String, value: String) = patch("trigger", trigger.setting(key, Auto.filled(value)))

    private fun words(vararg names: String): List<Pair<String, String>> =
        names.map { it to model.starters.kindWord(it) }

    /** A text the step keeps under its own name; empty takes it away. */
    private fun own(key: String, label: String = model.starters.kindWord(key), area: Boolean = false) =
        lines.field("node-$key", label, node[key].text, area = area) { patch(key, Auto.filled(it)) }

    // MARK: Its lines

    fun all(): Unit = with(lines) {
        own("title", adminText("workflows.stepName"))
        when (type) {
            "trigger" -> triggers()
            "gate" -> gate()
            "classify" -> classify()
            "board_action" -> boardAction()
        }
        named()
        when (type) {
            "tool" -> tool()
            "t3_session" -> select("access", adminText("workflows.v2.t3_session"), node["access"].text,
                words("read_only", "writer")) { patch("access", it) }
            "notify" -> own("message", adminText("workflows.v2.notify"), area = true)
            "human_approval" -> own("question", adminText("workflows.classify.question"))
            "hold" -> own("reason", adminText("workflows.v2.hold"))
        }
        if (step.prompts) own("prompt", adminText("workflows.input"), area = true)
        insertion()
        if (step.prompts) {
            val others = nodes.filter { it["type"].text in listOf("agent", "t3_session") && it.id != node.id }
            AutoPlanScenarios(this, model.starters, node["modelPlan"], others) { patch("modelPlan", it) }.all()
        }
        if (type != "trigger") joining()
    }

    private fun tool(): Unit = with(lines) {
        val tools = listOf(
            "web_search", "web_fetch", "dev_thread_publish", "dev_thread_organize", "dev_thread_group")
        select("tool", adminText("workflows.tool"), node["tool"].text,
            tools.map { it to model.starters.kindWord("tool_$it") }) {
            patch(mapOf("tool" to it, "args" to autoObject()))
        }
        organizeFields(entities.groups, node["tool"].text, node["args"]) { patch("args", it) }
    }

    private fun triggers(): Unit = with(lines) {
        val kind = trigger["kind"].text
        select("trigger", adminText("workflows.trigger"), kind, words(*AutoPlanStarters.TRIGGERS.toTypedArray())) {
            patch("trigger", AutoPlanStarters.trigger(it))
        }
        val typed = mapOf("ticket_assigned" to "role", "schedule" to "cron", "error_alert" to "provider")[kind]
        if (typed != null) {
            field(typed, model.starters.kindWord(typed), trigger[typed].text, verbatim = typed == "cron") {
                fires(typed, it)
            }
        }
        if (kind == "pr_event") {
            select("pr-event", adminText("workflows.v2.pr_event"), trigger["action"].text,
                words("opened", "synchronized", "checks_completed", "review_requested")) { fires("action", it) }
        }
    }

    private fun gate(): Unit = with(lines) {
        val cases = node["cases"].items
        cases.forEachIndexed { index, entry ->
            for (key in listOf("match", "outcome")) {
                val name = if (key == "match") "workflows.editorV2.condition" else "workflows.editorV2.conditionOutcome"
                field("$key-$index", adminText(name, "number" to index + 1), entry[key].text, verbatim = true) { text ->
                    patch("cases", cases.mapIndexed { at, held ->
                        if (at == index) held.setting(key, text) else held
                    })
                }
            }
            val remove = adminText("workflows.editorV2.removeCondition", "number" to index + 1)
            button("case-$index", remove, danger = true) {
                patch("cases", cases.filterIndexed { at, _ -> at != index })
            }
        }
        button("add-case", "+ " + adminText("workflows.editorV2.jmes")) {
            patch("cases", cases + autoObject("match" to "", "outcome" to ""))
        }
        own("defaultOutcome")
    }

    // MARK: A classifier

    private fun classify(): Unit = with(lines) {
        val config = node["config"]
        val columns = config["optionsFrom"].text.isNotEmpty()
        toggle("columns", adminText("workflows.v2.columns"), columns) {
            val next = if (columns) AutoClassifier.preset(session, "choice") else AutoPlanStarters.columns("")
            patch("config", next.setting("instructions", config["instructions"].text))
        }
        if (columns) {
            field("question", adminText("workflows.classify.question"), config["instructions"].text, area = true) {
                patch("config", config.setting("instructions", it))
            }
            select("confidence", adminText("workflows.classify.minimumConfidence"),
                config["minimumConfidence"].count.toString(), (1..100).map { it.toString() to "$it%" }) {
                patch("config", config.setting("minimumConfidence", it.toIntOrNull() ?: 75))
            }
            val names = liveColumns.map { session.page.projColumnName(it.json) } + adminText("workflows.v2.unsure")
            row("available", adminText("workflows.classify.outcomes"), Auto.joined(*names.toTypedArray()))
        } else {
            classifierFields(config, projected = true) { patch("config", config.patched(it).setting("source", null)) }
        }
        reads()
    }

    /** The ticket fields it reads, and how much of them there is on the ticket somebody loaded. */
    private fun reads(): Unit = with(lines) {
        val paths = node["source"].strings
        for (path in paths) button("source-$path", "$path ×") { patch("source", paths - path) }
        val values = mutableMapOf<String, AutoValue>()
        for (path in paths) {
            val parts = path.split(".")
            if (parts.size == 2) model.preview[parts[0]].fields[parts[1]]?.let { values[path] = it }
        }
        val size = if (values.size != paths.size) "—" else {
            AutoPlanGraph.compact(AutoValue.of(values)).toByteArray().size.toString()
        }
        row("size", adminText("workflows.input"), meta = size + " / " + AutoPlanGraph.SOURCE_LIMIT + " B")
    }

    // MARK: The board

    private fun boardAction(): Unit = with(lines) {
        select("action", adminText("workflows.v2.board_action"), node["action"].text, listOf(
            "move_to_column" to adminText("workflows.v2.move"),
            "create_ticket" to adminText("workflows.v2.create"))) { patch("action", it) }
        if (step.creates) {
            own("titleTemplate")
            return@with own("detail", area = true)
        }
        val overrides = node["overruleUncheckedEvals"].yes
        toggle("override", adminText("workflows.v2.override"), overrides) {
            patch("overruleUncheckedEvals", !overrides)
        }
        if (overrides) own("overruleReason", adminText("workflows.v2.reason"))
        val choosers = nodes.filter { it["config"]["optionsFrom"].text.isNotEmpty() }
        val input = adminText("workflows.input")
        select("from-step", input, node["fromStepId"].text,
            listOf("" to input) + choosers.map { it.id to it["title"].text }) {
            patch("fromStepId", Auto.filled(it))
        }
    }

    /** The agent, the person, the place or the workflow it names. */
    private fun named(): Unit = with(lines) {
        if (type == "agent" || step.creates || step.assigned) {
            val key = if (step.creates) "assigneeAgentId" else "agentId"
            val value = if (step.assigned) trigger[key].text else node[key].text
            entity("agent", adminText("workflows.agent"), entities.agents.map { it.id to it["name"].text }, value) {
                if (step.assigned) fires(key, it) else patch(key, Auto.filled(it))
            }
        }
        if (step.assigned) {
            val people = entities.people.map { person ->
                val names = listOf("displayName", "email", "uoaSub").map { person[it].text }
                person["userId"].text to names.firstOrNull { it.isNotEmpty() }.orEmpty()
            }
            entity("person", adminText("workflows.v2.userId"), people, trigger["userId"].text) {
                fires("userId", it)
            }
        }
        if (step.column || step.creates) places()
        if (type == "subworkflow") {
            entity("revision", adminText("workflows.v2.revisionId"), model.revisions, node["revisionId"].text) {
                patch("revisionId", it)
            }
        }
    }

    /** A project leads to its boards, and a board to its columns. */
    private fun places(): Unit = with(lines) {
        val cleared = trigger.setting("columnId", "")
        entity("project", adminText("workflows.editorV2.project"),
            entities.projects.map { it.id to it["name"].text }, entities.project) {
            entities.project = it
            entities.board = ""
            if (step.column) patch("trigger", cleared) else patch("boardId", null)
        }
        entity("board", adminText("workflows.editorV2.board"),
            entities.boards.map { it.id to session.page.projBoardName(it.json) },
            if (step.column) entities.board else node["boardId"].text) {
            if (step.column) {
                entities.board = it
                patch("trigger", cleared)
            } else {
                patch("boardId", Auto.filled(it))
            }
        }
        if (!step.column) return@with
        val listed = entities.boards.firstOrNull { it.id == entities.board }?.get("columns")?.items ?: liveColumns
        entity("column", adminText("workflows.editorV2.column"),
            listed.map { it.id to session.page.projColumnName(it.json) }, trigger["columnId"].text) {
            patch("trigger", trigger.setting("columnId", it))
        }
    }

    // MARK: What it reads, and what it waits for

    /** Puts a field of the ticket where this step reads its input. */
    private fun insertion(): Unit = with(lines) {
        val label = adminText("workflows.v2.insert")
        select("insert", label, "", listOf("" to label) + AutoPlanGraph.FIELDS.map { it to "{{$it}}" }) {
            if (it.isNotEmpty()) insert(it)
        }
    }

    private fun insert(path: String) {
        if (type == "classify") {
            val paths = node["source"].strings
            if (path !in paths) patch("source", paths + path)
            return
        }
        val key = when {
            step.prompts -> "prompt"
            type == "notify" -> "message"
            !node["detail"].isNull -> "detail"
            else -> "waitUntil"
        }
        patch(key, node[key].text + if (key == "waitUntil") path else "{{$path}}")
    }

    private fun joining(): Unit = with(lines) {
        val mode = node["joinMode"].text.ifEmpty { "all_active" }
        select("join", adminText("workflows.v2.joinMode"), mode,
            words("all_active", "all", "any", "quorum", "settled")) { patch("joinMode", it) }
        if (mode == "quorum") {
            wholeNumber("quorum", adminText("workflows.v2.quorum"), node["quorum"]) { patch("quorum", it) }
        }
        for (key in listOf("when", "waitUntil", "assert")) {
            field("node-$key", model.starters.kindWord(key), node[key].text, verbatim = true) {
                patch(key, Auto.filled(it))
            }
        }
    }
}
