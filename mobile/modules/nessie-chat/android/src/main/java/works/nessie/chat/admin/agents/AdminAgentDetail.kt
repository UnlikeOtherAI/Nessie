package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** One agent: who it is, how it is set up, and everything that belongs to it. */
@Composable
internal fun AdminAgentDetail(session: AdminSession, agentId: String) {
    var version by remember { mutableIntStateOf(0) }
    var name by remember { mutableStateOf("") }
    AdminScreen(
        session.page, name.ifEmpty { session.adminText("agents.detail.title") }, onRefresh = { version++ },
    ) {
        AdminAgentLoad(
            session, AdminAgentPath.agent(agentId), version, failure = session.adminText("agents.detail.loadFailed"),
            missing = session.adminText("agents.detail.notFound"),
        ) { answer ->
            val agent = AdminAgentRecord(answer.obj("data"))
            val team = agent.value.text("teamId")
            if (agent.id == agentId && (team.isEmpty() || team == session.viewer.teamId)) {
                LaunchedEffect(agent.name) { name = agent.name }
                AdminAgentStack { Prepared(session, agent) { version++ } }
            } else {
                NessieEmptyState(session.adminText("agents.detail.notFound"), icon = NessieIconName.Bot)
            }
        }
    }
}

/** Waits for an agent's files before its settings are drawn, so nobody types over words that were not read yet. */
@Composable
private fun Prepared(session: AdminSession, agent: AdminAgentRecord, reload: () -> Unit) {
    val files = remember(session, agent.id) { AdminAgentFiles(session, agent) }
    LaunchedEffect(files) { files.load() }
    if (files.settled) key(files.readable) { AgentPage(session, agent, files, reload) }
    else NessieSkeleton(variant = NessieSkeletonVariant.Detail, count = 4)
}

@Composable
private fun AgentPage(session: AdminSession, agent: AdminAgentRecord, files: AdminAgentFiles, reload: () -> Unit) {
    val form = remember(files) {
        AdminAgentForm(
            session, agent, files.modelOnly, files.funding,
            if (files.readable) files.documents else JSONObject(), files.readable,
        )
    }
    // The assistant goes on answering while its sheet is closed, and stops with the page.
    val scope = rememberCoroutineScope()
    val assistant = remember(form) { AdminAgentAssistant(form, scope) }
    var section by remember(files) {
        mutableStateOf(AdminAgentSection.of(session.query["tab"]) ?: AdminAgentSection.About)
    }
    var managed by remember(files) { mutableStateOf(false) }
    var portrait by remember { mutableStateOf(false) }
    var asking by remember { mutableStateOf(session.query["assistant"] == "chat") }
    val canEdit = !agent.builtIn && agent.canEdit(session.viewer)
    val tabs = agent.tabs(managed)
    val shown = if (section in tabs + agent.surfaces) section else AdminAgentSection.About
    val canAsk = canEdit && files.readable && files.documents.obj("core").text("state") != "draft_pending" &&
        shown != AdminAgentSection.Skills && shown != AdminAgentSection.Memories

    val select: (AdminAgentSection) -> Unit = { next ->
        if (next != section) {
            form.save.seal()
            section = next
        }
    }

    LaunchedEffect(form) {
        form.loadModels()
        if (agent.builtIn) managed = startedByNessie(session, agent.id)
    }
    LaunchedEffect(form.revision) { if (form.revision > 0) reload() }
    LaunchedEffect(form.staleDocuments) { if (form.staleDocuments > 0) files.readDocuments() }
    LaunchedEffect(files.documents) { form.save.adopt(files.documents) }
    DisposableEffect(form) { onDispose { form.save.seal() } }

    AdminAgentHeading(
        session, agent, canEdit, ask = if (canAsk) ({ asking = true }) else null,
        picture = if (canEdit && agent.showsPicture(session.viewer)) ({ portrait = true }) else null,
    )
    val strip = session.adminText("agentPage.tabs.ariaLabel")
    NessieTabStrip(
        shown.tab, select, tabs.map { NessieTab(it, it.title(session)) },
        Modifier.semantics { contentDescription = strip },
    )
    if (shown.isSurface) NessieSection(title = shown.title(session)) {
        NessieListRow(
            session.adminText("agentPage.advanced.back"), leading = NessieRowLeading.Icon(NessieIconName.Back),
            onClick = { select(AdminAgentSection.Advanced) },
        )
    }
    if (canEdit) Proposal(form)
    SavingState(form)
    when (shown) {
        AdminAgentSection.About -> AdminAgentAbout(form, files, select)
        AdminAgentSection.Advanced -> AdminAgentAdvanced(session, agent, select, reload)
        AdminAgentSection.Documents -> AdminAgentKnowledge(files)
        AdminAgentSection.Activity -> AdminAgentActivity(session, agent.id)
        AdminAgentSection.Access ->
            AdminAgentAccess(session, agent, form.proposedTools, { form.proposedTools = it }, reload)
        AdminAgentSection.Memories -> AdminAgentMemories(session, agent)
        AdminAgentSection.Skills -> AdminAgentSkills(session, agent)
        AdminAgentSection.Todos -> AdminAgentTodos(session, agent, reload)
        AdminAgentSection.Helpers -> AdminAgentHelpers(session, agent)
        AdminAgentSection.Schedule -> AdminAgentSchedule(session, agent)
    }

    NessieSheet(
        session.adminText("agents.avatar.editTitle"), portrait, { portrait = false }, size = NessieSheetSize.Large,
    ) { AdminAgentPortrait(session, agent, form.draft, reload) { portrait = false } }
    NessieSheet(
        session.adminText("agents.designer.assistant"), asking, { asking = false }, size = NessieSheetSize.Large,
    ) {
        AdminAgentAssistantChat(session, assistant, AdminAgentPageContext.about(session, shown)) { tool ->
            // The page behind the assistant turns to what it is about to change.
            when (tool) {
                "toggle_tool", "batch_toggle_tools", "set_tool_selection" -> select(AdminAgentSection.Access)
                "set_model", "set_name", "set_role", "set_system_prompt" -> select(AdminAgentSection.About)
            }
        }
        Proposal(form)
    }
}

/** A built-in agent has triggers only when something of Nessie's own starts it. */
private suspend fun startedByNessie(session: AdminSession, agentId: String): Boolean = try {
    session.envelope("/api/v1/workflows/agents/" + segment(agentId) + "/managed-run-sources")
        .rows("data").isNotEmpty()
} catch (gone: CancellationException) {
    throw gone
} catch (_: Exception) {
    false
}

@Composable
private fun Proposal(form: AdminAgentForm) {
    val session = form.session
    val fields = form.save.proposal
    if (fields.isEmpty()) return
    val names = session.agentWords.list(fields.map { it.label(session) })
    AdminAgentNote(session.adminText("agentPage.proposal.body", "fields" to names)) {
        NessieButton(
            session.adminText("agentPage.proposal.apply"), { form.save.apply() },
            variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact,
        )
        NessieButton(
            session.adminText("agentPage.proposal.discard"), { form.save.discard() }, size = NessieButtonSize.Compact,
        )
    }
}

@Composable
private fun SavingState(form: AdminAgentForm) {
    val session = form.session
    when (form.saving) {
        AdminAgentSaving.Idle -> Unit
        AdminAgentSaving.Saving -> AdminAgentLine(session.adminText("common.autosave.saving"))
        AdminAgentSaving.Saved -> AdminAgentLine(session.adminText("common.autosave.saved"))
        AdminAgentSaving.Failed -> AdminAgentNote(
            form.problem ?: session.adminText("common.autosave.failed"), tone = NessieTone.Danger,
        ) {
            if (form.canRetry) NessieButton(
                session.adminText("common.autosave.retry"), { form.save.retry() }, size = NessieButtonSize.Compact,
            )
        }
    }
}
