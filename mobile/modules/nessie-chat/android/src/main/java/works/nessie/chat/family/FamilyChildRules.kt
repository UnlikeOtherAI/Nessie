package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import java.text.Collator
import works.nessie.ui.*

private fun PageSession.familyRuleWord(key: String, vararg values: Pair<String, Any?>) =
    famHome("shell.memberRules.$key", *values)

private const val FAMILY_TEAM_RULES = "/api/v1/identity/supervision/guidance"

/** The helpers an admin can name for a child: the family's own, not spawned or built-in work ones. */
internal suspend fun PageSession.familyRuleAgents(): List<JSONObject> {
    val collator = Collator.getInstance(copy.locale)
    return projRows("/api/v1/agents?scope=all")
        .filter { it.text("parentAgentId").isEmpty() }
        .filter { it.text("agentKind") == "personal_assistant" || !it.optBoolean("systemManaged") }
        .sortedWith { a, b -> collator.compare(a.text("name"), b.text("name")) }
}

private data class FamilyRuleDraft(val id: String, val text: String, val agentId: String)

/** A list of house rules: one child's, or the rules for every child of the family. */
@Composable
private fun FamilyRuleList(
    session: PageSession,
    path: String,
    lines: List<JSONObject>,
    agents: List<JSONObject>,
    writable: Boolean,
    changed: () -> Unit,
) {
    val actions = rememberActions()
    var draft by remember(path) { mutableStateOf<FamilyRuleDraft?>(null) }
    val failure = session.familyRuleWord("guidance.saveFailed")
    val report: (Exception) -> String = { session.familyRefusalText(it, failure) }

    fun target(line: JSONObject): String {
        val agent = line.text("agentId")
        if (agent.isEmpty()) return session.familyRuleWord("guidance.allAgents")
        return agents.firstOrNull { it.id == agent }?.text("name") ?: session.familyRuleWord("guidance.formerAgent")
    }

    actions.error?.let { if (draft == null) FamilyRefusalLine(it) }
    NessieSection {
        if (lines.isEmpty()) NessieListRow(session.familyRuleWord("guidance.empty"))
        lines.forEach { line ->
            key(line.id) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    NessieListRow(
                        line.text("text"), modifier = Modifier.weight(1f), titleLines = 20,
                        subtitle = session.familyRuleWord("guidance.forWhom", "agent" to target(line)),
                    )
                    val remove = NessieMenuItem(
                        session.familyRuleWord("guidance.remove"), NessieIconName.Trash, destructive = true,
                    ) {
                        actions.submitRecovering("family-rule-remove", report) {
                            session.exchange("$path/${segment(line.id)}", "DELETE")
                            changed()
                        }
                    }
                    val edit = NessieMenuItem(session.familyRuleWord("guidance.edit"), NessieIconName.Pencil) {
                        actions.clearError()
                        draft = FamilyRuleDraft(line.id, line.text("text"), line.text("agentId"))
                    }
                    NessieMoreButton(listOf(if (writable) listOf(edit, remove) else listOf(remove)))
                }
            }
        }
    }
    if (writable) NessiePageMargin {
        NessieButton(
            session.familyRuleWord("guidance.add"),
            {
                actions.clearError()
                draft = FamilyRuleDraft("", "", "")
            },
            icon = NessieIconName.Plus, variant = NessieButtonVariant.Secondary, fullWidth = true,
        )
    }
    val value = draft ?: return
    val busy = actions.busy != null
    NessieSheet(
        title = session.familyRuleWord("guidance.title"), isPresented = true, onClose = { draft = null },
        size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            session.familyRuleWord(if (value.id.isEmpty()) "guidance.add" else "guidance.save"),
            enabled = !busy && value.text.isNotBlank(), isLoading = busy,
        ) {
            val body = JSONObject().put("text", value.text.trim())
                .put("agentId", value.agentId.ifEmpty { JSONObject.NULL })
            actions.submitRecovering("family-rule", report) {
                if (value.id.isEmpty()) session.post(path, body)
                else session.exchange("$path/${segment(value.id)}", "PATCH", body)
                draft = null
                changed()
            }
        },
    ) {
        actions.error?.let { FamilyRefusalLine(it) }
        NessiePageMargin {
            NessieFormField(session.familyRuleWord("guidance.textLabel")) {
                NessieTextArea(
                    value.text, { draft = value.copy(text = it.take(500)) },
                    session.familyRuleWord("guidance.placeholder"),
                )
            }
        }
        NessiePageMargin {
            NessieFormField(session.familyRuleWord("guidance.forLabel")) {
                NessieSelect(
                    session.familyRuleWord("guidance.forLabel"), value.agentId, { draft = value.copy(agentId = it) },
                    listOf(NessieOption("", session.familyRuleWord("guidance.allAgents"))) +
                        agents.map { NessieOption(it.id, it.text("name")) },
                )
            }
        }
    }
}

private class FamilyRules(
    val lines: List<JSONObject>,
    val refusal: String,
    val shared: List<JSONObject>?,
    val agents: List<JSONObject>,
)

/** The house rules tab: this child's rules, and the ones for every child. */
@Composable
internal fun FamilyChildRules(session: PageSession, child: FamilyMember) {
    val actions = rememberActions()
    val path = "${familyPersonPath(child.userId)}/guidance"
    val read = familyUncachedRead("${session.route.owner}:$path", actions.version) {
        val own = session.projObj(path)
        val mark = session.projObj(familySupervisionPath(child.userId))
        val shared = if (mark.optBoolean("supervised")) {
            session.projObj(FAMILY_TEAM_RULES).rows("lines")
        } else {
            null
        }
        // The rules stand on their own: a refused helper list leaves the For choice at "all helpers".
        val agents = familyOptional { session.familyRuleAgents() }.orEmpty()
        FamilyRules(own.rows("lines"), own.text("refusal"), shared, agents)
    }
    NessiePageMargin { NessieNotice(session.familyRuleWord("guidance.description", "name" to child.name)) }
    val value = read.value
    if (value == null) {
        if (read.failed) {
            NessieErrorState(session.familyRuleWord("guidance.loadFailed"), onRetry = { actions.refresh() })
        } else {
            NessieSkeleton(variant = NessieSkeletonVariant.List)
        }
        return
    }
    if (value.refusal.isEmpty()) {
        FamilyRuleList(session, path, value.lines, value.agents, true) { actions.refresh() }
        value.shared?.let { shared ->
            NessiePageMargin {
                NessieNotice(
                    session.familyRuleWord("guidance.supervisedDescription", "name" to child.name),
                    title = session.familyRuleWord("guidance.supervisedTitle"),
                )
            }
            FamilyRuleList(session, FAMILY_TEAM_RULES, shared, value.agents, true) { actions.refresh() }
        }
    } else {
        NessiePageMargin {
            NessieNotice(session.familyRuleWord("refusal.${value.refusal}", "name" to child.name))
        }
        // What was written before the refusal can still be taken off.
        if (value.lines.isNotEmpty()) {
            FamilyRuleList(session, path, value.lines, value.agents, false) { actions.refresh() }
        }
    }
}

/** One house rule added from under the chat that prompted it. */
@Composable
internal fun FamilyChatHouseRule(session: PageSession, child: FamilyMember, agents: List<JSONObject>) {
    val actions = rememberActions()
    var text by remember { mutableStateOf("") }
    var agentId by remember { mutableStateOf("") }
    var added by remember { mutableStateOf(false) }
    fun word(key: String, vararg values: Pair<String, Any?>) = session.famHouse("parents.rule.$key", *values)
    val helper = agents.firstOrNull { it.id == agentId } ?: agents.firstOrNull()
    val name = helper?.let { session.familyChildAgentName(it) } ?: word("helpers")
    if (agents.size > 1) NessiePageMargin {
        NessieSelect(
            word("forHelper"), helper?.id.orEmpty(), { agentId = it },
            agents.map { NessieOption(it.id, session.familyChildAgentName(it)) },
        )
    }
    NessiePageMargin {
        NessieFormField(word("label", "helper" to name, "name" to child.name)) {
            NessieTextField(
                text,
                {
                    text = it.take(500)
                    added = false
                },
                word("placeholder"),
            )
        }
    }
    NessiePageMargin {
        NessieButton(
            word("add"),
            {
                val rule = text.trim()
                added = false
                val failure = word("failed")
                actions.submitRecovering("family-chat-rule", { session.familyRefusalText(it, failure) }) {
                    session.post(
                        "${familyPersonPath(child.userId)}/guidance",
                        JSONObject().put("text", rule).put("agentId", helper?.id ?: JSONObject.NULL),
                    )
                    text = ""
                    added = true
                }
            },
            isLoading = actions.busy != null, enabled = actions.busy == null && text.isNotBlank(),
        )
    }
    if (added) NessiePageMargin { NessieNotice(word("added"), tone = NessieTone.Success) }
    actions.error?.let { FamilyRefusalLine(it) }
}
