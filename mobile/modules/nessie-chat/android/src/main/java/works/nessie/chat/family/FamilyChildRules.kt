package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** What the server said about a refused write, or the family's own words for it. */
internal fun Exception.familySaid(otherwise: String): String =
    (this as? PageFailure)?.detail?.text("message").orEmpty().ifEmpty { otherwise }

/**
 * The helpers a parent can name in a rule or tick for a child: the family's helpers, never a
 * spawned sub-helper or the app's own work agents (`member-rules/agent-choices.ts`).
 */
internal suspend fun PageSession.familyRuleHelpers(withAssistant: Boolean): List<NessieOption<String>> =
    familyOptional { projRows("/api/v1/agents?scope=all") }.orEmpty()
        .filter { it.text("parentAgentId").isEmpty() }
        .filter { it.text("agentKind") == "personal_assistant" || !it.optBoolean("systemManaged") }
        .filter { withAssistant || it.text("agentKind") != "personal_assistant" }
        .map { NessieOption(it.id, it.text("name")) }
        .sortedBy { it.title.lowercase(copy.locale) }

/** A rule being written; `id` is empty for a new one. */
private data class FamilyRuleDraft(val id: String, val text: String, val helper: String?)

/**
 * One list of house rules: the child's own, or the one for every child in the family. `path` is
 * where the list lives: a child's `…/guidance`, or `/api/v1/identity/supervision/guidance`.
 * `refusal` says why nothing can be changed here, when the server says so.
 */
@Composable
internal fun FamilyRuleList(
    session: PageSession, path: String, title: String, footer: String, helpers: List<NessieOption<String>>,
    modifier: Modifier = Modifier, refusal: (String) -> String = { "" },
) {
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    var draft by remember { mutableStateOf<FamilyRuleDraft?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    val read = familyUncachedRead(path, actions.version) { session.projObj(path) }
    val answer = read.value

    /** "Every helper", the helper's name, or that the helper has gone. */
    fun name(agent: String): String = when {
        agent.isEmpty() -> session.fam("shell.memberRules.guidance.allAgents")
        else -> helpers.firstOrNull { it.value == agent }?.title ?: session.fam("shell.memberRules.guidance.formerAgent")
    }

    fun change(target: String, method: String, body: JSONObject?) {
        if (saving) return
        saving = true
        failure = null
        scope.launch {
            try {
                session.exchange(target, method, body)
                draft = null
                actions.refresh()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refused: Exception) {
                failure = refused.familySaid(session.fam("shell.memberRules.guidance.saveFailed"))
            } finally {
                saving = false
            }
        }
    }

    NessieSection(modifier, title = title, footer = footer) {
        when {
            answer == null && read.failed -> NessieErrorState(
                session.fam("shell.memberRules.guidance.loadFailed"), layout = NessieStateLayout.Inline,
                onRetry = actions::refresh)
            answer == null -> NessieSkeleton(count = 2)
            answer.text("refusal").isNotEmpty() -> NessieListRow(refusal(answer.text("refusal")), titleLines = 6)
            else -> {
                val lines = answer.rows("lines")
                lines.forEach { line ->
                    NessieListRow(
                        line.text("text"),
                        subtitle = session.fam("shell.memberRules.guidance.forWhom", "agent" to name(line.text("agentId"))),
                        accessory = NessieRowAccessory.Chevron, titleLines = 6,
                        onClick = {
                            failure = null
                            draft = FamilyRuleDraft(line.id, line.text("text"), line.text("agentId").ifEmpty { null })
                        },
                    )
                }
                // With no rules yet, the row that adds one says so.
                NessieListRow(
                    session.fam("shell.memberRules.guidance.add"),
                    subtitle = if (lines.isEmpty()) session.fam("shell.memberRules.guidance.empty") else null,
                    leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                    onClick = {
                        failure = null
                        draft = FamilyRuleDraft("", "", null)
                    },
                )
            }
        }
    }
    draft?.let { rule ->
        val known = rule.id.isNotEmpty()
        val target = if (known) "$path/${segment(rule.id)}" else path
        NessieSheet(
            title, isPresented = true, onClose = { if (!saving) draft = null },
            confirm = NessieSheetAction(
                session.fam(if (known) "shell.memberRules.guidance.save" else "shell.memberRules.guidance.add"),
                enabled = rule.text.isNotBlank() && !saving, isLoading = saving,
            ) {
                change(
                    target, if (known) "PATCH" else "POST",
                    JSONObject().put("text", rule.text.trim()).put("agentId", rule.helper ?: JSONObject.NULL))
            },
        ) {
            FamilyStack {
                NessieFormField(session.fam("shell.memberRules.guidance.textLabel"), isRequired = true) {
                    NessieTextArea(
                        rule.text, { draft = rule.copy(text = it.take(500)) },
                        session.fam("shell.memberRules.guidance.placeholder"), minLines = 3,
                    )
                }
                NessieFormField(session.fam("shell.memberRules.guidance.forLabel")) {
                    NessieSelect(
                        session.fam("shell.memberRules.guidance.allAgents"), rule.helper,
                        { draft = rule.copy(helper = it) }, helpers,
                    )
                }
            }
            failure?.let { FamilyRefusalLine(it) }
            if (known) {
                NessiePageMargin {
                    NessieButton(
                        session.fam("shell.memberRules.guidance.remove"), { change(target, "DELETE", null) },
                        icon = NessieIconName.Trash, variant = NessieButtonVariant.Plain, destructive = true,
                        fullWidth = true, enabled = !saving,
                    )
                }
            }
        }
    }
}

/**
 * The House rules tab: what every helper sticks to with this child, then the rules for every child
 * in the family. The child sees that there are rules, never what they say.
 */
@Composable
internal fun FamilyChildRules(session: PageSession, child: FamilyChild) {
    val helpers = produceState(emptyList<NessieOption<String>>(), session.route.owner) {
        value = session.familyRuleHelpers(withAssistant = true)
    }.value
    FamilyRuleList(
        session, child.path("guidance"), session.fam("shell.memberRules.guidance.title"),
        session.fam("shell.memberRules.guidance.description", "name" to child.name), helpers,
        Modifier.testTag("family.child.rules"),
    ) { session.fam("shell.memberRules.refusal.$it", "name" to child.name) }
    FamilyRuleList(
        session, "/api/v1/identity/supervision/guidance", session.fam("shell.memberRules.guidance.supervisedTitle"),
        session.fam("shell.memberRules.guidance.supervisedDescription", "name" to child.name), helpers,
        Modifier.testTag("family.child.rulesForAll"),
    )
}

/**
 * "Tell Digit how to help Tom" under a chat a parent is reading: one house rule for this child and
 * this chat's helper, added to the list the House rules tab shows. Nothing is written in the chat.
 * `helpers` are the helpers in the chat (`{id, name}`).
 */
@Composable
internal fun FamilyChatHouseRule(session: PageSession, child: FamilyChild, helpers: List<JSONObject>) {
    val scope = rememberCoroutineScope()
    var text by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var added by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    val helper = helpers.firstOrNull { it.id == chosen } ?: helpers.firstOrNull()

    fun add() {
        val rule = text.trim().take(500)
        if (rule.isEmpty() || busy) return
        busy = true
        failure = null
        scope.launch {
            try {
                session.page(
                    child.path("guidance"), JSONObject().put("text", rule).put("agentId", helper?.id ?: JSONObject.NULL))
                text = ""
                added = true
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refused: Exception) {
                failure = refused.familySaid(session.fam("parents.rule.failed"))
            } finally {
                busy = false
            }
        }
    }

    val label = session.fam(
        "parents.rule.label", "helper" to (helper?.text("name") ?: session.fam("parents.rule.helpers")),
        "name" to child.name)
    Column(Modifier.testTag("family.child.chatRule"), verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
        FamilyStack {
            if (helpers.size > 1) {
                NessieFormField(session.fam("parents.rule.forHelper")) {
                    NessieSelect(
                        helper?.text("name").orEmpty(), helper?.id, { chosen = it },
                        helpers.map { NessieOption(it.id, it.text("name")) },
                    )
                }
            }
            NessieFormField(label) {
                NessieTextArea(
                    text,
                    {
                        text = it
                        // Clearing the box after a rule is added is no edit: the confirmation stays.
                        if (it.isNotEmpty()) added = false
                    },
                    session.fam("parents.rule.placeholder"), minLines = 2, maxLines = 5,
                )
            }
            NessieButton(
                session.fam("parents.rule.add"), ::add, icon = NessieIconName.Plus, variant = NessieButtonVariant.Primary,
                fullWidth = true, isLoading = busy, enabled = !busy && text.isNotBlank(),
            )
            if (added) {
                NessieText(session.fam("parents.rule.added"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            }
        }
        failure?.let { FamilyRefusalLine(it) }
    }
}
