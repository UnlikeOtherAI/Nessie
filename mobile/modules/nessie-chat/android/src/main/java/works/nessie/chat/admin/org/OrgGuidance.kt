package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Lines agents follow when they work for one member, or for every supervised member of the team when [shared]. */
@Composable
internal fun OrgGuidance(session: AdminSession, name: String, path: String, shared: Boolean) {
    val copy = OrgCopy(session)
    OrgLoaded(session, path, copy.rules("guidance.loadFailed")) { answer, reload ->
        val refusal = answer.obj("data").text("refusal")
        if (refusal.isEmpty()) OrgLoaded(session, OrgAgentChoices.PATH) { agents, _ ->
            Lines(session, name, path, shared, answer.obj("data").rows("lines"),
                OrgAgentChoices.read(session, agents, assistant = true), reload)
        } else NessieSection(title = copy.rules("guidance.title")) {
            NessieListRow(copy.rules("refusal.$refusal", "name" to name),
                leading = NessieRowLeading.Icon(NessieIconName.Lock), titleLines = 4)
        }
    }
}

/** A line being written. [id] is empty for a new one. */
private data class LineDraft(val id: String = "", val text: String = "", val agent: String = "")

/** What the server stores in one line. */
private const val LINE_LIMIT = 500

@Composable
private fun Lines(
    session: AdminSession, name: String, path: String, shared: Boolean, lines: List<JSONObject>,
    agents: List<NessieOption<String>>, reload: () -> Unit,
) {
    val copy = OrgCopy(session)
    val action = rememberOrgAction()
    var draft by remember { mutableStateOf<LineDraft?>(null) }
    fun write(work: suspend () -> Unit) =
        action.run("guidance", { session.orgMessage(it, copy.rules("guidance.saveFailed")) }) {
            work()
            reload()
        }
    NessieSection(title = if (shared) copy.rules("guidance.supervisedTitle") else copy.rules("guidance.title"),
        footer = if (shared) copy.rules("guidance.supervisedDescription", "name" to name)
        else copy.rules("guidance.description", "name" to name)) {
        if (lines.isEmpty()) NessieListRow(copy.rules("guidance.empty"))
        for (line in lines) key(line.id) {
            val agent = line.text("agentId")
            val whom = if (agent.isEmpty()) copy.rules("guidance.allAgents")
                else agents.firstOrNull { it.value == agent }?.title ?: copy.rules("guidance.formerAgent")
            OrgMenuRow(if (action.busy) emptyList() else listOf(
                NessieMenuItem(copy.rules("guidance.edit"), icon = NessieIconName.Pencil) {
                    draft = LineDraft(line.id, line.text("text"), agent)
                },
                NessieMenuItem(copy.rules("guidance.remove"), icon = NessieIconName.Trash, destructive = true) {
                    write { session.delete(path + "/" + segment(line.id)) }
                },
            )) {
                NessieListRow(line.text("text"), subtitle = copy.rules("guidance.forWhom", "agent" to whom),
                    titleLines = 8)
            }
        }
        NessieListRow(copy.rules("guidance.add"),
            leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
            onClick = if (action.busy) null else ({ draft = LineDraft() }))
    }
    val shown = draft
    if (shown == null) {
        OrgProblem(session, action)
        return
    }
    NessieSheet(copy.rules("guidance.title"), isPresented = true, onClose = { draft = null },
        size = NessieSheetSize.Large, confirm = NessieSheetAction(
            if (shown.id.isEmpty()) copy.rules("guidance.add") else copy.rules("guidance.save"),
            enabled = shown.text.isNotBlank(), isLoading = action.busy) {
            write {
                val body = orgBody("text" to shown.text, "agentId" to shown.agent.ifEmpty { null })
                if (shown.id.isEmpty()) session.post(path, body)
                else session.patch(path + "/" + segment(shown.id), body)
                draft = null
            }
        }) {
        NessiePageMargin {
            NessieFormField(copy.rules("guidance.textLabel"), isRequired = true) {
                NessieTextArea(shown.text, { draft = shown.copy(text = it.take(LINE_LIMIT)) },
                    copy.rules("guidance.placeholder"))
            }
        }
        OrgSelect(copy.rules("guidance.forLabel"), shown.agent,
            listOf(NessieOption("", copy.rules("guidance.allAgents"))) + agents) { draft = shown.copy(agent = it) }
        OrgProblem(session, action)
    }
}
