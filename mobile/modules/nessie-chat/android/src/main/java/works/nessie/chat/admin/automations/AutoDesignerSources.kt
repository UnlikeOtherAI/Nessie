package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import java.text.Collator

/** Something a step can be made from: an agent, a tool, a kind of trigger, a kind of question. */
internal class AutoStepSource(
    val id: String,
    val type: String,
    val label: String,
    val detail: String? = null,
    val meta: String? = null,
    val config: AutoValue = autoObject(),
    /** What the step is called when that is not the source's own name. */
    val name: String? = null,
)

/** One group of the Add step sheet. */
internal class AutoStepGroup(
    val id: String, val label: String, val sources: List<AutoStepSource>, val empty: String? = null,
)

/**
 * The rooms a Message Send step can post to when a person runs the workflow (`message-channels.ts`): the person
 * is in the room, the room takes everyone's messages and it is not a system room.
 */
internal fun postableChannels(channels: List<AutoValue>): List<AutoValue> = channels.filter {
    it["viewerCanPost"].yes && !it["adminOnlyPosting"].yes && it["systemChannelType"].text.isEmpty()
}

/** What the steps of a workflow are made from (`node-sources.ts`, `useWorkflowDesignerState.ts`). */
internal class AutoDesignerSources(private val session: AdminSession) {
    private var agents by mutableStateOf(emptyList<AutoStepSource>())
    private var tools by mutableStateOf(emptyList<AutoStepSource>())
    var channels by mutableStateOf(emptyList<AutoValue>())
        private set
    var channelsRead by mutableStateOf(false)
        private set

    suspend fun load(): Unit = coroutineScope {
        val people = async { read("/api/v1/agents") }
        val kit = async { read("/api/v1/integrations/tools") }
        val rooms = async { read("/api/v1/messaging/channels") }
        people.await()?.let { agents = agents(it) }
        kit.await()?.let { tools = tools(it) }
        rooms.await()?.let {
            channels = it
            channelsRead = true
        }
    }

    private suspend fun read(path: String): List<AutoValue>? = try {
        session.autoRead(path).items
    } catch (stopped: CancellationException) {
        throw stopped
    } catch (_: Exception) {
        null
    }

    private fun sorted(sources: List<AutoStepSource>): List<AutoStepSource> {
        val order = Collator.getInstance(session.page.copy.locale)
        return sources.sortedWith { one, two -> order.compare(one.label, two.label) }
    }

    private fun agents(rows: List<AutoValue>): List<AutoStepSource> = sorted(rows.filter {
        it["parentAgentId"].text.isEmpty() && it["agentKind"].text != "personal_assistant"
    }.map { row ->
        val role = Auto.filled(row["role"].text)
        val name = row["name"].text.ifBlank { session.adminText("workflows.untitledAgent") }
        AutoStepSource(row.id, "agent", name, role, role, autoObject("agentId" to row.id))
    })

    private fun tools(rows: List<AutoValue>): List<AutoStepSource> = sorted(rows.filter { it.id in TOOLS }.map { row ->
        val restricted = row["safe"].raw == false
        AutoStepSource(
            row.id, "tool", row["label"].text.ifEmpty { session.adminText("workflows.untitledTool") },
            Auto.joined(row["description"].text,
                if (restricted) session.adminText("workflows.restricted") else null),
            if (restricted) "restricted" else "safe", autoObject("toolName" to row.id))
    })

    private val triggers: List<AutoStepSource> get() = AutoStepGraph.TRIGGER_TYPES.map { type ->
        val word = AutoStepGraph.triggerWord(session, type)
        AutoStepSource(type, "trigger", word, meta = word, config = autoObject("type" to type))
    }

    private val transforms: List<AutoStepSource> get() {
        val detail = session.adminText("workflows.transformMeta")
        return listOf(
            AutoStepSource("transform", "transform", session.adminText("workflows.transform"), detail, detail))
    }

    /** The three kinds of question, each a card already set up for it. */
    private val questions: List<AutoStepSource> get() = AutoClassifier.KINDS.map { kind ->
        val lines = AutoLines(session)
        val word = AutoClassifier.kindWord(session, kind)
        AutoStepSource(
            "classify", "classifier", word, lines.word(Auto.adminKey("workflows.classify.kindHelp." + kind), kind),
            config = AutoClassifier.preset(session, kind),
            name = lines.word(Auto.adminKey("workflows.classify.defaultLabel." + kind), word))
    }

    val groups: List<AutoStepGroup> get() = listOf(
        AutoStepGroup("trigger", session.adminText("workflows.triggers"), triggers),
        AutoStepGroup("tools", session.adminText("workflows.tools"), tools, session.adminText("workflows.noTools")),
        AutoStepGroup("transform", session.adminText("workflows.transform"), transforms),
        AutoStepGroup("classifier", session.adminText("workflows.classifier"), questions),
        AutoStepGroup(
            "agents", session.adminText("workflows.agents"), agents, session.adminText("workflows.noAgents")),
    )

    /** What a step can be switched to. A classifier's answer type is a setting of it, not another step. */
    fun options(type: String): List<AutoStepSource> = when (type) {
        "agent" -> agents
        "tool" -> tools
        "trigger" -> triggers
        "transform" -> transforms
        else -> emptyList()
    }

    /** The agent's or tool's own name, for a step that was named for what it does. */
    fun name(step: AutoStep): String? = if (step.type != "agent" && step.type != "tool") null else {
        options(step.type).firstOrNull { it.id == step.source }?.label
    }

    fun word(type: String): String = AutoLines(session).word(Auto.adminKey("workflows." + type), type)

    private companion object {
        val TOOLS = setOf("change_detect", "message_send", "state_get", "state_put", "web_fetch", "web_search")
    }
}
