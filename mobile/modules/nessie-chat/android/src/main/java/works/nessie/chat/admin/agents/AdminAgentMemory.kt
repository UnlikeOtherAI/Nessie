package works.nessie.chat

import androidx.compose.runtime.*
import java.util.UUID
import org.json.JSONObject
import works.nessie.ui.*

private const val LONGEST_MEMORY = 100_000

/** One memory: its words, where they came from, and the way to correct, trust or forget them. */
@Composable
internal fun AdminAgentMemory(
    session: AdminSession, agentId: String, first: String, changed: () -> Unit, forgotten: () -> Unit,
) {
    val actions = rememberAdminAgentActions(session)
    // A correction makes another revision, which is then the one on screen.
    var revision by remember(first) { mutableStateOf(first) }
    var editing by remember(first) { mutableStateOf(false) }
    var forgetting by remember(first) { mutableStateOf(false) }
    var saved by remember(first) { mutableStateOf<String?>(null) }
    val path = AdminAgentPath.agent(agentId, "/memories/") + segment(revision)
    AdminAgentLoad(
        session, path, actions.version, explain = { AdminAgentMemoryWords.refusal(session, it) },
    ) { answer ->
        val memory = answer.obj("data")
        AdminAgentStack {
            if (editing && memory.optBoolean("canEdit")) {
                MemoryEditor(session, memory, revision, actions.busy, cancel = {
                    actions.clear()
                    editing = false
                }) { words ->
                    actions.run("edit") {
                        val body = agentBody("markdown" to words, "requestId" to UUID.randomUUID().toString())
                        val result = session.post("$path/revisions", body)
                        saved = if (result.text("state") == "active") session.adminText("agents.memories.corrected")
                        else session.adminText("agents.memories.saved")
                        editing = false
                        val next = result.text("revisionId")
                        if (next.isEmpty() || next == revision) actions.refresh() else revision = next
                        changed()
                    }
                }
            } else {
                saved?.let { AdminAgentNote(it, tone = NessieTone.Success) }
                MemoryReader(session, memory, actions.busy, trust = { reliable ->
                    actions.run("reliable") {
                        session.put("$path/reliable", agentBody("reliable" to reliable))
                        actions.refresh()
                        changed()
                    }
                }, edit = {
                    saved = null
                    editing = true
                }) { forgetting = true }
            }
            actions.refusal?.let {
                AdminAgentNote(
                    AdminAgentMemoryWords.refusal(session, it), tone = NessieTone.Danger,
                    onDismiss = { actions.clear() },
                )
            }
        }
    }
    NessieConfirm(
        isPresented = forgetting, title = session.adminText("agents.memories.forgetTitle"),
        message = session.adminText("agents.memories.forgetBody"),
        confirmTitle = session.adminText("agents.memories.forget"),
        cancelTitle = session.adminText("agents.memories.cancel"),
        onConfirm = {
            actions.run("forget") {
                session.post("$path/forget")
                changed()
                forgotten()
            }
        },
        onDismiss = { forgetting = false },
    )
}

@Composable
private fun MemoryReader(
    session: AdminSession, memory: JSONObject, busy: String?, trust: (Boolean) -> Unit, edit: () -> Unit,
    forget: () -> Unit,
) {
    val slot = memory.text("slot")
    NessieSection {
        NessieListRow(
            if (slot.isEmpty()) AdminAgentMemoryWords.role(session, memory.text("role"))
            else AdminAgentMemoryWords.slot(session, slot),
            subtitle = agentJoined(
                AdminAgentMemoryWords.state(session, memory),
                if (memory.text("scope") == "shared") session.adminText("agents.memories.shared")
                else session.adminText("agents.memories.personal"),
            ),
            leading = NessieRowLeading.Icon(NessieIconName.Brain),
        )
    }
    memory.optJSONObject("learning")?.let { Learning(session, memory.text("state"), it, busy, trust) }
    AdminAgentMarkdown(session, memory.text("markdown"))
    val sources = memory.rows("sources")
    if (sources.isNotEmpty()) NessieSection(title = session.adminText("agents.memories.learnedIn")) {
        sources.forEachIndexed { index, source ->
            key(index) {
                val href = source.text("href")
                NessieListRow(
                    AdminAgentMemoryWords.source(session, source),
                    leading = NessieRowLeading.Icon(NessieIconName.Link),
                    accessory = if (href.isEmpty()) null else NessieRowAccessory.Chevron,
                    onClick = if (href.isEmpty()) null else ({ session.open(href) }),
                )
            }
        }
    }
    if (memory.optBoolean("otherAgent")) AdminAgentLine(session.adminText("agents.memories.otherAgent"))
    if (memory.optBoolean("canEdit")) AdminAgentButton(
        session.adminText("agents.memories.edit"), icon = NessieIconName.Pencil, enabled = busy == null,
        onClick = edit,
    )
    if (memory.optBoolean("canForget")) AdminAgentButton(
        session.adminText("agents.memories.forget"), icon = NessieIconName.Trash, destructive = true,
        busy = busy == "forget", enabled = busy == null, onClick = forget,
    )
}

/** How a procedure has done so far, and whether a person vouches for it. */
@Composable
private fun Learning(
    session: AdminSession, state: String, learning: JSONObject, busy: String?, trust: (Boolean) -> Unit,
) {
    val words = session.agentWords
    val run = learning.text("lastSuccessfulRunHref")
    val reason = learning.text("stateReason")
    if (state == "candidate" || state == "provisional") {
        AdminAgentNote(session.adminText("agents.memories.unverifiedProcedure"), tone = NessieTone.Warning)
    }
    NessieSection(footer = session.adminText("agents.memories.reliableHelp")) {
        NessieListRow(
            session.adminText(
                "agents.memories.evidence", "applied" to words.number(learning.agentWhole("applied")),
                "passed" to words.number(learning.agentWhole("passed")),
                "failed" to words.number(learning.agentWhole("failed")),
            ),
            subtitle = if (reason.isEmpty()) null else session.adminText("agents.memories.stateReasons." + reason),
            leading = NessieRowLeading.Icon(NessieIconName.BarChart),
        )
        if (run.isNotEmpty()) NessieListRow(
            session.adminText("agents.memories.lastSuccessfulRun"),
            leading = NessieRowLeading.Icon(NessieIconName.CheckCircle), accessory = NessieRowAccessory.Chevron,
            onClick = { session.open(run) },
        )
        NessieSwitchRow(
            session.adminText("agents.memories.reliable"), state == "active", trust, isBusy = busy == "reliable",
            lockedReason = if (learning.optBoolean("canSetReliable")) null else blocked(session, learning),
        )
    }
}

private fun blocked(session: AdminSession, learning: JSONObject): String =
    when (learning.text("reliableRefusal")) {
        "requires_trials" -> session.adminText("agents.memories.reliableBlocked.requires_trials")
        "retired" -> session.adminText("agents.memories.reliableBlocked.retired")
        else -> session.adminText("agents.memories.reliableBlocked.write_denied")
    }

@Composable
private fun MemoryEditor(
    session: AdminSession, memory: JSONObject, revision: String, busy: String?, cancel: () -> Unit,
    correct: (String) -> Unit,
) {
    var draft by remember(revision) { mutableStateOf(memory.text("markdown")) }
    val local = memory.text("store") == "local"
    val replaces = local && memory.text("correctionState") == "active"
    NessieSectionHeader(session.adminText("agents.memories.editTitle"))
    AdminAgentField(
        session.adminText("agents.memories.editLabel"),
        help = when {
            local && revision.startsWith("learned.") ->
                session.adminText("agents.memories.localCandidateEditGuidance")
            replaces -> session.adminText("agents.memories.personalEditGuidance")
            else -> session.adminText("agents.memories.editGuidance")
        },
    ) {
        NessieTextArea(
            draft, { draft = it }, placeholder = "", minLines = 8, maxLines = 24, enabled = busy == null,
        )
    }
    AdminAgentButton(
        if (replaces) session.adminText("agents.memories.updatePreference")
        else session.adminText("agents.memories.proposeCorrection"),
        variant = NessieButtonVariant.Primary, busy = busy == "edit",
        enabled = draft.isNotBlank() && draft != memory.text("markdown") && draft.length <= LONGEST_MEMORY,
    ) { correct(draft) }
    AdminAgentButton(session.adminText("agents.memories.cancel"), enabled = busy == null, onClick = cancel)
}
