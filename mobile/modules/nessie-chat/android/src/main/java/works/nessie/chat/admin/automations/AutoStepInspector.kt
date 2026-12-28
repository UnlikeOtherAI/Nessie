package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import works.nessie.ui.NessieTone

/** The settings of one step (`WorkflowInspector.tsx`), and in [outputs] where its ways out lead. */
@Composable
internal fun AutoStepInspector(
    session: AdminSession, model: AutoDesignerModel, sources: AutoDesignerSources, step: AutoStep,
    /** What the last test run made of it. */
    ran: AutoValue?, samples: AutoValue, outputs: AutoLines.() -> Unit,
) {
    val state = remember { AutoInspectorState() }
    AutoItems(session.autoLines { AutoInspectorLines(this, model, sources, step, state).all(ran, samples, outputs) })
}

/** What is open in the inspector; it goes with the step. */
private class AutoInspectorState {
    var removing by mutableStateOf(false)
    var json by mutableStateOf<String?>(null)
    var sample by mutableStateOf("")
    var expanded by mutableStateOf(emptySet<String>())
}

private const val RESULT = "{{steps.<id>.output.result}}"

private class AutoInspectorLines(
    private val lines: AutoLines, private val model: AutoDesignerModel, private val sources: AutoDesignerSources,
    private val step: AutoStep, private val state: AutoInspectorState,
) {
    fun all(ran: AutoValue?, samples: AutoValue, outputs: AutoLines.() -> Unit): Unit = with(lines) {
        if (state.removing) return@with removal()
        val advanced = adminText("workflows.advancedJson")
        val json = state.json
        toggle("raw", advanced, json != null) {
            state.json = if (json == null) step.config.pretty() else null
            model.unreadable = false
        }
        if (json != null) {
            field("json", advanced, json, area = true, limit = 100_000, verbatim = true,
                error = if (model.unreadable) adminText("workflows.configJsonError") else null) { write(it) }
        } else {
            settings(samples)
        }
        if (ran != null) outcome(ran)
        if (upstream.isNotEmpty()) {
            row("token-help", adminText("workflows.useEarlierOutput"), adminText("workflows.tokenHelp"))
            for (earlier in upstream) code("token-" + earlier.id, earlier.label, "{{steps." + earlier.id + ".output}}")
        }
        outputs()
        button("remove", adminText("workflows.removeStep"), danger = true) { state.removing = true }
    }

    private fun removal(): Unit = with(lines) {
        heading("question", adminText("workflows.removeStepQuestion", "name" to step.label))
        notice("warning", adminText("workflows.removeStepBody"), NessieTone.Warning)
        button("confirm", adminText("workflows.removeStep"), primary = true, danger = true) { model.remove(step.id) }
        button("cancel", adminText("common.cancel")) { state.removing = false }
    }

    private fun write(text: String) {
        state.json = text
        val config = AutoValue.parse(text)?.takeIf { it.isObject }
        model.unreadable = config == null
        if (config != null) model.editStep(step.id) { it.copy(config = config) }
    }

    private fun patch(key: String, value: String) = model.patch(step.id, mapOf(key to value))

    private fun setting(
        key: String, label: String, placeholder: String = "", area: Boolean = false, warning: String? = null,
    ) {
        val value = step.config[key].text
        lines.field("config-$key", label, value, area = area, placeholder = placeholder,
            error = if (value.isEmpty()) warning else null,
            verbatim = step.type == "transform" || step.type == "tool") { patch(key, it) }
    }

    // MARK: What it does

    private fun settings(samples: AutoValue): Unit = with(lines) {
        field("name", adminText("workflows.stepName"), step.label) { name ->
            model.editStep(step.id) { it.copy(label = name) }
        }
        val known = sources.options(step.type)
        val named = known.map { source ->
            val meta = when (step.type) {
                "trigger" -> null
                "tool" -> source.meta?.let { sources.word(it) }
                else -> source.meta
            }
            source.id to Auto.joined(source.label, meta)
        }
        val gone = step.type != "classifier" && known.none { it.id == step.source }
        val options = if (gone) listOf(step.source to step.source) + named else named
        if (options.size > 1) {
            select("source", if (step.type == "trigger") adminText("workflows.triggerTypeLabel")
                else sources.word(step.type), step.source, options) { id ->
                known.firstOrNull { it.id == id }?.let { model.turn(step.id, it) }
            }
        }
        when (step.type) {
            "agent" -> agent()
            "tool" -> tool()
            "classifier" -> classifierFields(step.config) { model.patch(step.id, it) }
            "trigger" -> trigger()
            else -> transform(samples)
        }
    }

    /**
     * The room a step works in, with the warning its kind gives while none is chosen. A saved room that is no
     * longer offered stays the shown value, with what is wrong with it, so it can be seen and changed.
     */
    private fun room(missing: String, offered: List<AutoValue>): Unit = with(lines) {
        val channel = step.config["channelId"].text
        val name = { row: AutoValue -> row["label"].text.ifEmpty { row["name"].text } }
        val stale = channel.isNotEmpty() && sources.channelsRead && offered.none { it.id == channel }
        val saved = if (stale) sources.channels.firstOrNull { it.id == channel } else null
        val kept = if (!stale) emptyList() else {
            listOf(channel to (saved?.let(name) ?: adminText("workflows.unavailableChannel")))
        }
        select("channel", adminText("workflows.channel"), channel,
            listOf("" to adminText("workflows.chooseChannel")) + kept + offered.map { it.id to name(it) }) {
            patch("channelId", it)
        }
        if (channel.isEmpty()) notice("channel-required", missing, NessieTone.Warning)
        if (stale) {
            val wrong = if (saved == null) adminText("workflows.channelUnavailable")
                else adminText("workflows.channelNotPostable")
            notice("channel-stale", wrong, NessieTone.Warning)
        }
    }

    private fun agent(): Unit = with(lines) {
        room(adminText("workflows.agentNeedsChannel"), sources.channels)
        setting("prompt", adminText("workflows.instruction"), adminText("workflows.instructionPlaceholder"),
            area = true)
        setting("subject", adminText("workflows.subjectOptional"), adminText("workflows.threadSubject"))
    }

    private fun message(): Unit = with(lines) {
        room(adminText("workflows.messageNeedsChannel"), postableChannels(sources.channels))
        val label = adminText("workflows.messageBody")
        val body = step.config["body"].text
        field("config-body", label, body, area = true, placeholder = adminText("workflows.messagePlaceholder"),
            error = if (body.isEmpty()) adminText("workflows.sourceRequired", "label" to label) else null) {
            patch("body", it)
        }
    }

    /** The settings each tool reads; it cannot run without the first. */
    private fun tool(): Unit = with(lines) {
        val tool = step.config["toolName"].text.ifEmpty { step.source }
        if (tool == "message_send") return@with message()
        val key = Triple("key", adminText("workflows.stateKey"), adminText("workflows.exampleLastPrice"))
        val fields = when (tool) {
            "change_detect" -> listOf(key, Triple("value", adminText("workflows.valueCompare"), RESULT))
            "state_get" -> listOf(key)
            "state_put" -> listOf(key, Triple("value", adminText("workflows.value"), RESULT))
            "web_fetch" -> listOf(Triple("url", adminText("workflows.url"), "https://…"))
            "web_search" -> listOf(
                Triple("query", adminText("workflows.searchQuery"), adminText("workflows.searchPlaceholder")))
            else -> emptyList()
        }
        fields.forEachIndexed { index, (name, label, example) ->
            setting(name, label, example, warning = if (index > 0) null else {
                adminText("workflows.sourceRequired", "label" to label)
            })
        }
    }

    private fun trigger(): Unit = with(lines) {
        val type = step.config["type"].text.ifEmpty { step.source }
        val word = if (type in AutoStepGraph.TRIGGER_TYPES) AutoStepGraph.triggerWord(session, type)
            else adminText("workflows.trigger")
        notice("intro", adminText("workflows.triggerIntro", "label" to step.label, "trigger" to word))
        button("triggers", adminText("workflows.manageTriggers")) { session.open("/admin/automations") }
    }

    // MARK: Expressions

    private val upstream: List<AutoStep> =
        if (step.type == "trigger") emptyList() else AutoSteps.upstream(model.graph.steps, model.graph.edges, step.id)

    private fun transform(samples: AutoValue): Unit = with(lines) {
        setting("expression", adminText("workflows.expression"), area = true,
            warning = adminText("workflows.expressionRequired"))
        setting("source", adminText("workflows.sourceContext"))
        val ids = upstream.map { it.id }.toSet()
        val known = samples.fields.filterKeys { it in ids }
        if (known.isEmpty()) return@with notice("samples", adminText("workflows.noSamples"))
        val context = AutoJMESPath.samples(known, step.config.fields["source"]) ?: return@with
        val available = upstream.filter { it.id in context.outputs }
        val from = available.firstOrNull { it.id == state.sample } ?: available.firstOrNull() ?: return@with
        val value = context.outputs[from.id] ?: return@with
        select("samples", adminText("workflows.sampleData"), from.id, available.map { it.id to it.label }) {
            state.sample = it
        }
        branch(AutoJMESPath.tree(from.id, value, context.relative))
        val answer = AutoJMESPath.preview(session, step.config["expression"].text, context.document) ?: return@with
        answer.refusal?.let { notice("preview", it, NessieTone.Danger) }
        answer.value?.let { code("preview", adminText("workflows.preview"), it.pretty()) }
    }

    private fun branch(branch: AutoJMESPath.Branch): Unit = with(lines) {
        val expression = branch.expression
        row("sample-$expression", adminText("workflows.insertExpression", "expression" to expression),
            branch.preview) { patch("expression", expression) }
        if (branch.children.isEmpty()) return@with
        val open = expression in state.expanded
        button("expand-$expression", if (open) adminText("workflows.collapseTree")
            else adminText("workflows.expandTree")) {
            state.expanded = if (open) state.expanded - expression else state.expanded + expression
        }
        if (open) branch.children.forEach { branch(it) }
    }

    // MARK: What it gave

    private fun outcome(ran: AutoValue): Unit = with(lines) {
        row("status", adminText("workflows.lastTestRun"), flowStepStatus(ran["status"].text))
        Auto.filled(ran["errorMessage"].text)?.let { notice("failed", it, NessieTone.Danger) }
        if (ran["output"].fields.isNotEmpty()) {
            code("output", adminText("workflows.output"), ran["output"].pretty())
        }
    }
}
