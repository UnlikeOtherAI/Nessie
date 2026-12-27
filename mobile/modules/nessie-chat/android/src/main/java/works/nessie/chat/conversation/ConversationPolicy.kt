package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import kotlin.math.roundToInt

private data class Acknowledgement(val emoji: String, val description: String)
internal data class DecisionOption(
    val id: String, val description: String = "", val agent: String = "", val instructions: String = "",
    val principalUserId: String = "",
) {
    constructor(option: JSONObject) : this(
        option.id, option.text("description"), option.obj("followUp").text("agentId"),
        option.obj("followUp").text("instructions"), option.obj("followUp").text("principalUserId"),
    )

    fun selectAgent(next: String) = if (next == agent) this else copy(agent = next, principalUserId = "")

    fun serialize(): JSONObject = JSONObject().put("id", id.trim()).put("description", description.trim()).apply {
        if (agent.isNotBlank()) {
            val work = JSONObject().put("agentId", agent).put("instructions", instructions.trim())
            if (principalUserId.isNotBlank()) work.put("principalUserId", principalUserId)
            put("followUp", work)
        }
    }
}
private data class DecisionQuestion(val id: String, val instructions: String, val options: List<DecisionOption>)

private class PolicyEditor(source: JSONObject) {
    var enabled by mutableStateOf(source.optBoolean("enabled"))
    var guidance by mutableStateOf(source.text("instructions"))
    var confidence by mutableIntStateOf((source.optDouble("minimumProbability", 0.8) * 100).roundToInt().coerceIn(0, 100))
    var reactions by mutableStateOf(source.rows("reactions").map { Acknowledgement(it.text("emoji"), it.text("description")) })
    var questions by mutableStateOf(source.rows("questions").map { q ->
        DecisionQuestion(q.id, q.text("instructions"), q.rows("options").map { DecisionOption(it) })
    })
    fun serialize(): JSONObject {
        val body = JSONObject().put("version", 1).put("enabled", enabled).put("instructions", guidance.trim())
            .put("minimumProbability", confidence / 100.0)
        body.put("reactions", JSONArray(reactions.map {
            JSONObject().put("emoji", it.emoji.trim()).put("description", it.description.trim())
        }))
        body.put("questions", JSONArray(questions.map { q ->
            JSONObject().put("id", q.id.trim()).put("instructions", q.instructions.trim())
                .put("options", JSONArray(q.options.map { it.serialize() }))
        }))
        return body
    }
    fun problem(): String? {
        if (guidance.isBlank()) return "Enter channel guidance before saving."
        if (guidance.trim().length > 4000) return "Channel guidance must be 4000 characters or fewer."
        val seen = mutableSetOf<String>()
        for (r in reactions) {
            val emoji = r.emoji.trim()
            if (emoji.length !in 1..32 || emoji == "👀" || emoji.none { it.isSurrogate() || it.code > 0x2000 })
                return "Each acknowledgement needs a valid emoji other than 👀."
            if (!seen.add(emoji)) return "Duplicate acknowledgement emoji."
            if (r.description.trim().length !in 1..500) return "Each acknowledgement needs a description."
        }
        val valid = Regex("[a-zA-Z0-9_-]{1,64}")
        val ids = mutableSetOf<String>()
        for (q in questions) {
            if (!valid.matches(q.id.trim()) || !ids.add(q.id.trim())) {
                return "Each question needs a unique identifier (letters, digits, _ or -)."
            }
            if (q.instructions.trim().length !in 1..4000) return "Each question needs instructions."
            if (q.options.size !in 2..16) return "Each decision question needs between 2 and 16 outcomes."
            val names = mutableSetOf<String>()
            for (o in q.options) {
                if (!valid.matches(o.id.trim()) || !names.add(o.id.trim())) {
                    return "Each outcome needs a unique identifier (letters, digits, _ or -)."
                }
                if (o.description.trim().length !in 1..1000) return "Each outcome needs a description."
                if (o.agent.isNotBlank() && o.instructions.trim().length !in 1..4000) {
                    return "Follow-up work requires instructions for the chosen agent."
                }
            }
            if (q.options.none { it.agent.isEmpty() }) return "At least one outcome in each question must have no follow-up work."
        }
        if (serialize().toString().toByteArray().size > 16000) return "Could not complete this action. Check the details and try again."
        return null
    }
}

private fun <T> List<T>.replacingAt(index: Int, value: T?): List<T> =
    toMutableList().apply { if (value == null) removeAt(index) else set(index, value) }

@Composable
internal fun ConversationPolicy(
    session: PageSession, channel: JSONObject, agents: List<JSONObject>, manage: Boolean, actions: PageActions,
    patch: (String, Any) -> Unit,
) {
    val t = session.copy
    val stored = channel.obj("decisionPolicy")
    val editor = remember(channel.id, stored.toString()) { PolicyEditor(stored) }
    val mutable = manage && actions.busy == null
    val options = listOf(NessieOption("", t("No further work"))) +
        agents.map { NessieOption(it.id, it.conversationLabel()) }
    @Composable fun input(label: String, value: String, limit: Int, update: (String) -> Unit) {
        NessieFormField(t(label), isRequired = true) {
            if (limit > 500) NessieTextArea(value, { update(it.take(limit)) }, t(label), minLines = 2, enabled = mutable)
            else NessieTextField(value, update, t(label), maxLength = limit, enabled = mutable)
        }
    }
    if (!manage) NessieText(t("Only members of this channel, or an organisation owner or admin, can change how its agents respond."))
    NessieSwitchRow(t("Use Jev for this channel"), editor.enabled, { if (mutable) editor.enabled = it },
        isBusy = actions.busy != null, lockedReason = if (manage) null else t("conversation.decisionPolicy"))
    input("Channel guidance", editor.guidance, 4000) { editor.guidance = it }
    val confidence = t("Minimum confidence (%lld%%)", editor.confidence)
    if (mutable) NessieStepper(confidence, editor.confidence, { editor.confidence = it }, min = 0, max = 100)
    else NessieText(confidence)
    NessieSection(title = t("Acknowledgements (%lld)", editor.reactions.size)) {
        editor.reactions.forEachIndexed { index, item ->
            fun change(next: Acknowledgement?) { editor.reactions = editor.reactions.replacingAt(index, next) }
            input("Emoji", item.emoji, 32) { change(item.copy(emoji = it)) }
            input("When to use it", item.description, 500) { change(item.copy(description = it)) }
            if (mutable) NessieButton(t("Remove"), { change(null) }, destructive = true)
        }
        if (mutable && editor.reactions.size < 16) NessieButton(t("Add acknowledgement"), {
            editor.reactions = editor.reactions + Acknowledgement("✅", "")
        })
    }
    NessieSectionHeader(t("Decisions and follow-up work"))
    editor.questions.forEachIndexed { index, question ->
        fun change(next: DecisionQuestion?) { editor.questions = editor.questions.replacingAt(index, next) }
        NessieSection {
            input("Identifier", question.id, 64) { change(question.copy(id = it)) }
            input("What should be decided?", question.instructions, 4000) { change(question.copy(instructions = it)) }
            question.options.forEachIndexed { position, option ->
                fun replace(next: DecisionOption?) = change(question.copy(options = question.options.replacingAt(position, next)))
                input("Option ID", option.id, 64) { replace(option.copy(id = it)) }
                input("Description", option.description, 1000) { replace(option.copy(description = it)) }
                NessieFormField(t("Follow-up agent")) {
                    NessieSelect(t("Follow-up agent"), option.agent, { replace(option.selectAgent(it)) },
                        options, enabled = mutable)
                }
                if (option.agent.isNotBlank()) input("Follow-up instructions", option.instructions, 4000) {
                    replace(option.copy(instructions = it))
                }
                if (mutable && question.options.size > 2) NessieButton(t("Remove"), { replace(null) }, destructive = true)
            }
            if (mutable && question.options.size < 16) NessieButton(t("Add option"), {
                val id = (1..16).map { "option_$it" }.first { candidate -> question.options.none { it.id == candidate } }
                change(question.copy(options = question.options + DecisionOption(id)))
            })
            if (mutable) NessieButton(t("Delete"), { change(null) }, destructive = true)
        }
    }
    if (mutable && editor.questions.size < 8) NessieButton(t("Add decision"), {
        val id = (1..8).map { "decision_$it" }.first { candidate -> editor.questions.none { it.id == candidate } }
        editor.questions = editor.questions + DecisionQuestion(id, "", listOf(
            DecisionOption("action", agent = agents.firstOrNull()?.id.orEmpty()),
            DecisionOption("unrelated", t("This message is unrelated to the question."))))
    })
    if (manage) {
        val issue = editor.problem()
        if (issue != null) NessieErrorState(t(issue), layout = NessieStateLayout.Inline)
        NessieButton(t("Save"), { patch("decisionPolicy", editor.serialize()) },
            enabled = mutable && issue == null, isLoading = actions.busy == "decisionPolicy",
            variant = NessieButtonVariant.Primary)
    }
}
