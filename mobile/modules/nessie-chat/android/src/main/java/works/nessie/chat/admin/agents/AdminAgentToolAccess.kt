package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** What an agent may use, saved a switch at a time. */
internal class AdminAgentToolAccess(
    private val session: AdminSession, private val agent: AdminAgentRecord, private val scope: CoroutineScope,
) {
    private class Change(val tool: AdminAgentTool, val on: Boolean)

    var catalog by mutableStateOf<AdminAgentToolCatalog?>(null)
        private set
    var problem by mutableStateOf<String?>(null)
        private set
    var saving by mutableStateOf(false)
        private set
    var refusal by mutableStateOf<String?>(null)
        private set
    var notice by mutableStateOf<String?>(null)
        private set

    /** What the switches say, and what the server last confirmed. */
    private var want by mutableStateOf(emptyMap<String, Boolean>())
    private var have = want

    val state: Map<String, Boolean> get() = want

    suspend fun load(editable: Boolean) {
        problem = null
        val admin = session.viewer.isOwnerOrAdmin && editable
        val advertising = agent.value.text("recruitKey") == "advertising-agent"
        val skipsCrm = advertising || agent.builtIn && !agent.isAssistant
        try {
            val next = coroutineScope {
                val builtIns = async { session.envelope("/api/v1/integrations/tools").rows("data") }
                val registry = async {
                    if (admin) session.envelope("/api/v1/integrations/mcp/tools").rows("data") else emptyList()
                }
                val crm = async {
                    if (skipsCrm) JSONObject() else session.get(
                        AdminAgentPath.query(
                            "/api/v1/integrations/products/deep-crm/agent-tools", "agentId" to agent.id,
                        ),
                    )
                }
                val own = if (agent.isAssistant) {
                    AdminAgentToolCatalog.personal(session, builtIns.await(), agent.todosEnabled)
                } else {
                    AdminAgentToolCatalog.shared(session, builtIns.await(), registry.await(), admin)
                }
                (if (advertising) own.forAdvertising(session) else own).withCrm(session, crm.await())
            }
            val policy = if (agent.isAssistant) emptyMap() else AdminAgentToolPolicy.of(agent.value.obj("toolPolicy"))
            want = next.openingPolicy(policy)
            have = want
            catalog = next
        } catch (gone: CancellationException) {
            throw gone
        } catch (error: Exception) {
            problem = session.errorMessage(error, session.adminText("agents.designer.tools.loadFailed"))
        }
    }

    fun set(changes: Map<String, Boolean>) {
        want = want + changes
        if (saving) return
        saving = true
        scope.launch {
            try {
                while (flush()) Unit
            } finally {
                saving = false
            }
        }
    }

    /** Sends what differs. True when there may be more, because a switch moved while this was on its way. */
    private suspend fun flush(): Boolean {
        val catalog = catalog ?: return false
        val sent = want
        fun moved(tool: AdminAgentTool) =
            (have[tool.key] ?: tool.defaultEnabled) != (sent[tool.key] ?: tool.defaultEnabled)
        fun change(tool: AdminAgentTool) = Change(tool, sent[tool.key] ?: tool.defaultEnabled)
        val granted = catalog.tools.filter { it.guarded && moved(it) }.map { listOf(change(it)) }
        val crm = catalog.crmTools.filter { it.crm?.explicit == true && !it.locked && moved(it) }.map { change(it) }
        val batches = granted + crm.groupBy { it.tool.crm?.instance }.values.flatMap { it.chunked(100) }
        val body = policy(catalog, have, sent)
        if (batches.isEmpty() && body.length() == 0) return false
        notice = null
        val removed = mutableListOf<String>()
        var names = emptyList<String>()
        val words = session.agentWords
        try {
            for (batch in batches) {
                names = batch.map { it.tool.label }
                removed += send(batch)
            }
            names = emptyList()
            if (body.length() > 0) {
                session.put(AdminAgentPath.agent(agent.id), body)
                have = have + catalog.ordinary.mapNotNull { tool -> sent[tool.key]?.let { tool.key to it } }
            }
            refusal = null
        } catch (gone: CancellationException) {
            throw gone
        } catch (error: Exception) {
            val reason = session.errorMessage(error, session.adminText("agents.tools.saveFailed"))
            refusal = if (names.isEmpty()) reason else words.adminCount(
                "agents.deepCrm.saveFailed", names.size, "reason" to reason, "tools" to words.list(names),
            )
            want = have
        }
        if (removed.isNotEmpty() && refusal == null) {
            notice = session.adminText("agents.deepCrm.removedTools", "tools" to words.list(removed))
        }
        return want != sent && refusal == null
    }

    private fun policy(
        catalog: AdminAgentToolCatalog, before: Map<String, Boolean>, after: Map<String, Boolean>,
    ): JSONObject {
        val own = catalog.ordinary.filter { !catalog.isAdvertising || it.key !in AdminAgentAdvertising.names }
        val next = AdminAgentToolPolicy.build(own, after)
        val body = JSONObject()
        if (next != AdminAgentToolPolicy.build(own, before)) body.put("toolPolicy", JSONObject(next))
        if (catalog.isAdvertising) {
            val changes = AdminAgentAdvertising.names
                .filter { (before[it] ?: true) != (after[it] ?: true) }.associateWith { after[it] ?: true }
            if (changes.isNotEmpty()) body.put("advertisingToolChanges", JSONObject(changes))
        }
        return body
    }

    /** Grants a batch, leaving out tools their app has since taken away. Returns the names of those. */
    private suspend fun send(batch: List<Change>): List<String> {
        var rest = batch
        val removed = mutableListOf<String>()
        val base = "/api/v1/integrations/mcp/tools/"
        val target = "policy-targets/" + segment(agent.id)
        while (rest.isNotEmpty()) {
            try {
                val only = rest.singleOrNull()
                if (only != null) {
                    session.patch(base + segment(only.tool.grant) + "/" + target, agentBody("enabled" to only.on))
                } else {
                    val entries = rest.map { mapOf("enabled" to it.on, "toolRegistryEntryId" to it.tool.grant) }
                    session.patch(base + target, agentBody("entries" to entries))
                }
                have = have + rest.map { it.tool.key to it.on }
                break
            } catch (error: PageFailure) {
                if (error.agentStatus != 404 || error.agentCode != "TOOL_REGISTRY_ENTRY_NOT_FOUND") throw error
                val named = error.agentDetails.text("toolRegistryEntryId")
                val gone = rest.firstOrNull { it.tool.grant == named }
                    ?: rest.singleOrNull()?.takeIf { named.isEmpty() } ?: throw error
                if (gone.tool.crm == null) throw error
                catalog = catalog?.retireCrmTool(gone.tool.key)
                removed += gone.tool.label
                rest = rest - gone
            }
        }
        return removed
    }
}

/** The tools of an agent by what they are for. A group opens as a sheet; a search shows its switches in place. */
@Composable
internal fun AdminAgentToolPicker(
    session: AdminSession, groups: List<AdminAgentToolGroup>, state: Map<String, Boolean>,
    readOnly: Boolean = false, onToggle: (String, Boolean) -> Unit = { _, _ -> },
) {
    var search by remember { mutableStateOf("") }
    var opened by remember { mutableStateOf<String?>(null) }
    val wanted = search.trim()
    if (groups.isEmpty()) {
        NessieEmptyState(session.adminText("agents.designer.tools.noneRegistered"), icon = NessieIconName.Tools)
        return
    }
    NessiePageMargin {
        NessieSearchField(search, { search = it }, placeholder = session.adminText("agents.designer.tools.search"))
    }
    if (wanted.isEmpty()) {
        NessieSection {
            for (group in groups) key(group.id) {
                NessieListRow(
                    group.title, subtitle = agentJoined(group.detail, counted(session, group, state), separator = "\n"),
                    accessory = NessieRowAccessory.Chevron, subtitleLines = 4, onClick = { opened = group.id },
                )
            }
        }
    } else {
        val found = groups.mapNotNull { it.narrowed(wanted) }
        if (found.isEmpty()) {
            NessieEmptyState(
                session.adminText("agents.designer.tools.noMatches", "query" to wanted), icon = NessieIconName.Search,
            )
        }
        for (group in found) key(group.id) { ToolSections(session, groups, group, state, readOnly, onToggle) }
    }
    val chosen = groups.firstOrNull { it.id == opened }
    NessieSheet(
        chosen?.title.orEmpty(), isPresented = chosen != null, onClose = { opened = null },
        size = NessieSheetSize.Large,
    ) {
        if (chosen != null) ToolSections(session, groups, chosen, state, readOnly, onToggle)
    }
}

private fun counted(session: AdminSession, group: AdminAgentToolGroup, state: Map<String, Boolean>): String {
    val enabled = group.tools.count { AdminAgentToolPolicy.isOn(it, state) }
    return session.adminText("agents.designer.tools.enabledCount", "enabled" to enabled, "total" to group.tools.size)
}

@Composable
private fun ToolSections(
    session: AdminSession, groups: List<AdminAgentToolGroup>, group: AdminAgentToolGroup,
    state: Map<String, Boolean>, readOnly: Boolean, onToggle: (String, Boolean) -> Unit,
) {
    for (part in group.parts ?: listOf(group)) key(part.id) {
        // A search narrows what is drawn, never what the switch of a whole group moves.
        val whole = groups.flatMap { listOf(it) + it.parts.orEmpty() }.firstOrNull { it.id == part.id } ?: part
        val movable = whole.tools.filter { AdminAgentToolPolicy.canMove(it, state) }
        val locked = whole.tools.count { it.locked && it.crm != null }
        val ownerOnly = if (readOnly || locked == 0) null
        else session.agentWords.adminCount("agents.deepCrm.groupOwnerOnly", locked)
        NessieSection(title = part.title, footer = ownerOnly) {
            if (!readOnly && movable.size > 1) {
                val all = movable.all { AdminAgentToolPolicy.isOn(it, state) }
                val label = if (movable.size < whole.tools.size) {
                    if (all) "agents.designer.tools.disableEditable" else "agents.designer.tools.enableEditable"
                } else {
                    if (all) "agents.designer.tools.disableSection" else "agents.designer.tools.enableSection"
                }
                val title = session.adminText(label, "section" to whole.title)
                NessieListRow(title, leading = NessieRowLeading.Icon(NessieIconName.Sliders), onClick = {
                    for (tool in movable) {
                        if (AdminAgentToolPolicy.isOn(tool, state) == all) onToggle(tool.key, !all)
                    }
                })
            }
            for (tool in part.tools) key(tool.key) {
                val on = AdminAgentToolPolicy.isOn(tool, state)
                val movableHere = !readOnly && AdminAgentToolPolicy.canMove(tool, state)
                val project = if (tool.projectOnly) session.adminText("agents.overhaul.projectDelegatedOnly") else null
                val stale = movableHere && tool.crm?.stale == true && !on && tool.key !in state
                val renewal = if (stale) session.adminText("agents.deepCrm.staleGrant") else null
                NessieSwitchRow(
                    tool.label, on, { onToggle(tool.key, it) },
                    detail = agentJoined(
                        agentJoined(tool.detail, project, renewal, separator = " "), tool.code, separator = "\n",
                    ),
                    lockedReason = if (movableHere) null else lockReason(session, tool, on, state),
                )
            }
        }
    }
}

/** Why a switch cannot be moved here, or the plain state for somebody who only reads. */
private fun lockReason(
    session: AdminSession, tool: AdminAgentTool, on: Boolean, state: Map<String, Boolean>,
): String = when {
    AdminAgentToolPolicy.isIncluded(tool, state) -> session.adminText("agents.overhaul.checklistIncluded")
    tool.key in AdminAgentTool.channelGranted -> session.adminText("agents.overhaul.channelServiceGranted")
    tool.crm?.explicit == true && !on ->
        if (tool.crm.stale) session.adminText("agents.deepCrm.staleGrant")
        else session.adminText("agents.deepCrm.explicitCaption")
    on -> session.adminText("agents.designer.tools.enabled", "name" to tool.label)
    else -> session.adminText("agents.designer.tools.disabled", "name" to tool.label)
}

/** An agent's tools on its own page: switches for who may change them, the same list to read for everybody else. */
@Composable
internal fun AdminAgentTools(
    session: AdminSession, agent: AdminAgentRecord, editable: Boolean, form: AdminAgentForm,
) {
    val scope = rememberCoroutineScope()
    val access = remember(session, agent.id, scope) { AdminAgentToolAccess(session, agent, scope) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(access, attempt) { access.load(editable) }
    val catalog = access.catalog
    fun changes() = if (editable && catalog != null) {
        catalog.review(form.pendingToolSelection, form.proposedTools, access.state)
    } else emptyMap()
    val proposed = changes()
    LaunchedEffect(catalog, form.pendingToolSelection) {
        if (catalog != null && form.pendingToolSelection != null) {
            form.proposedTools = changes()
            form.pendingToolSelection = null
        }
    }
    if (editable) ToolStatus(session, access, proposed) {
        form.pendingToolSelection = null
        form.proposedTools = emptyMap()
    }
    if (agent.isAssistant) {
        val base = if (agent.todosEnabled) session.adminText("agents.tools.personalAssistantAllTools")
        else session.adminText("agents.tools.personalAssistantAllToolsExceptTodos")
        val crm = if (catalog?.crmTools.isNullOrEmpty()) null
        else session.adminText("agents.deepCrm.personalAssistantTools")
        AdminAgentNote(agentJoined(base, crm, separator = " "))
    }
    val problem = access.problem
    when {
        catalog != null -> AdminAgentToolPicker(
            session, catalog.groups, access.state + proposed, readOnly = !editable,
        ) { key, on ->
            form.proposedTools = changes() - key
            form.pendingToolSelection = null
            access.set(mapOf(key to on))
        }
        problem != null ->
            NessieErrorState(problem, layout = NessieStateLayout.Inline, onRetry = { attempt++ })
        else -> NessieSpinner(label = session.adminText("agents.designer.tools.loading"))
    }
}

@Composable
private fun ToolStatus(
    session: AdminSession, access: AdminAgentToolAccess, proposed: Map<String, Boolean>,
    clear: () -> Unit,
) {
    if (!session.viewer.isOwnerOrAdmin) AdminAgentNote(session.adminText("agents.tools.protectedAccessOwnerOnly"))
    if (proposed.isNotEmpty()) {
        AdminAgentNote(session.agentWords.adminCount("agents.tools.assistantProposed", proposed.size)) {
            Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                NessieButton(
                    session.adminText("agents.tools.discardProposed"), clear,
                    size = NessieButtonSize.Compact,
                )
                NessieButton(
                    session.adminText("agents.tools.applyProposed"),
                    {
                        access.set(proposed)
                        clear()
                    },
                    variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact,
                )
            }
        }
    }
    access.refusal?.let { AdminAgentNote(it, tone = NessieTone.Danger) }
    access.notice?.let { AdminAgentNote(it) }
    if (access.saving) NessiePageMargin { NessieSaveStatus(NessieSaveState.Saving) }
}
