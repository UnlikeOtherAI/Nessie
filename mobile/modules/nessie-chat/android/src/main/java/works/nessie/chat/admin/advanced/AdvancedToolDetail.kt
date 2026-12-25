package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** One tool: what it is, whether agents may call it, and which agents hold it. */
@Composable
internal fun AdvancedToolDetail(session: AdminSession, id: String) {
    val actions = rememberAdvancedActions(session)
    val rules = remember(session) { AdvancedTools(session) }
    var name by remember(id) { mutableStateOf("") }
    AdminScreen(
        session.page, name.ifEmpty { session.adminText("workflowTools.detail.title") },
        onRefresh = { actions.refresh() },
    ) {
        if (!session.viewer.isOwnerOrAdmin) NessieEmptyState(session.adminText("common.adminAccessRequired"))
        else AdvancedRead(
            session, id, session.adminText("workflowTools.detail.loadToolsError"), version = actions.version,
            load = {
                val tools = session.envelope(AdvancedTools.BASE).rows("data")
                name = tools.firstOrNull { it.id == id }?.let { rules.label(it) }.orEmpty()
                tools
            },
        ) { tools ->
            val tool = tools.firstOrNull { it.id == id }
            if (tool == null) NessieEmptyState(session.adminText("workflowTools.detail.notFound"))
            else ToolDetails(session, actions, rules, tool, tools)
        }
    }
}

@Composable
private fun ToolDetails(
    session: AdminSession, actions: AdvancedActions, rules: AdvancedTools, tool: JSONObject, tools: List<JSONObject>,
) {
    NessieSection {
        NessieListRow(
            rules.kind(tool), subtitle = rules.words(tool).second, subtitleLines = 20, accessory = rules.status(tool),
        )
    }
    NessieSection {
        NessieValueRow(session.adminText("workflowTools.field.toolId"), tool.text("toolId"), isMonospaced = true)
        NessieValueRow(session.adminText("workflowTools.field.scopeKey"), tool.text("scopeKey"), isMonospaced = true)
        NessieValueRow(session.adminText("workflowTools.field.version"), tool.text("version"))
        NessieValueRow(
            session.adminText("workflowTools.field.enabled"),
            if (tool.optBoolean("enabled")) session.adminText("workflowTools.field.yes")
            else session.adminText("workflowTools.field.no"),
        )
        NessieValueRow(
            session.adminText("workflowTools.field.tags"),
            tool.advancedStrings("tags").joinToString(", ").ifEmpty { "—" },
        )
        NessieValueRow(
            session.adminText("workflowTools.field.bundle"), tool.text("bundleId").ifEmpty { "—" },
            isMonospaced = true,
        )
        NessieValueRow(
            session.adminText("workflowTools.field.mcpInstance"), tool.text("mcpInstanceId").ifEmpty { "—" },
            isMonospaced = true,
        )
    }
    listOf(
        "inputSchema" to session.adminText("workflowTools.field.inputSchema"),
        "outputSchema" to session.adminText("workflowTools.field.outputSchema"),
        "transportConfig" to session.adminText("workflowTools.field.transportConfig"),
    ).filter { !tool.isNull(it.first) }.forEach { (field, title) ->
        key(field) { AdvancedFold(title) { AdvancedCopyField(session, title, tool.advancedReadable(field)) } }
    }
    if (AdvancedTools.reviewable(tool)) Verdict(session, actions, tool)
    NessieSectionHeader(session.adminText("workflowTools.detail.agentAccess"))
    if (tool.optBoolean("requiresExplicitGrant")) {
        // Holding one of the research tools holds the tool that updates a run.
        val research = tools.filter {
            it.text("managedProductSlug") == "deep-water" && !it.isNull("mcpInstanceId")
        }.map { it.text("policyKey") }
        AdvancedText(session.adminText("workflowTools.detail.explicitHint"))
        ToolAccess(session, tool, research, actions.version)
    } else {
        AdvancedText(session.adminText("workflowTools.detail.agentChoiceHint"))
        NessieSection {
            NessieListRow(
                session.adminText("workflowTools.detail.agentsLink"), accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/admin/agents") },
            )
        }
    }
}

@Composable
private fun Verdict(session: AdminSession, actions: AdvancedActions, tool: JSONObject) {
    val status = tool.text("status")
    fun apply(next: String) =
        actions.run(next, session.adminText("workflowTools.review.error"), exactly = true) {
            val body = JSONObject().put("status", next)
                .put("toolRegistryEntryIds", listOf(tool.id).advancedArray())
            session.post(AdvancedTools.BASE + "/status", body)
            actions.refresh()
        }
    NessieSectionHeader(session.adminText("workflowTools.review.title"))
    AdvancedText(
        when (status) {
            "pending_review" -> session.adminText("workflowTools.review.pending")
            "active" -> session.adminText("workflowTools.review.approved")
            else -> session.adminText("workflowTools.review.disabled")
        },
    )
    AdvancedOutcome(actions)
    AdvancedButton(
        session.adminText("workflowTools.review.approve"), variant = NessieButtonVariant.Primary,
        loading = actions.busy == "active", enabled = actions.busy == null && status != "active",
    ) { apply("active") }
    AdvancedButton(
        session.adminText("workflowTools.review.disable"), destructive = true, loading = actions.busy == "disabled",
        enabled = actions.busy == null && status != "disabled",
    ) { apply("disabled") }
}

/** What one agent has of a tool that is off until somebody grants it. */
private class AdvancedToolHold(tool: JSONObject, target: JSONObject, research: List<String>) {
    private val policy = target.obj("toolPolicy")
    val assistant = target.text("agentKind") == "personal_assistant"
    /** The Personal Assistant always has every built-in tool it may have, whatever its policy says. */
    val always = assistant && tool.optBoolean("heldByPersonalAssistant")
    val held = always || policy.optBoolean(tool.text("policyKey"))
    val managed = !always && held && tool.text("toolId") == "deep_water_run_update" &&
        (research.any { policy.optBoolean(it) } || policy.keys().asSequence().any {
            it.startsWith("__nessie_deep_water_bundle__:") && policy.optBoolean(it)
        })
}

@Composable
private fun ToolAccess(session: AdminSession, tool: JSONObject, research: List<String>, version: Int) {
    val actions = rememberAdvancedActions(session)
    val copy = rememberAdvancedCopy(session)
    AdvancedOutcome(actions)
    AdvancedRead(
        session, "targets", session.adminText("workflowTools.detail.loadAgentsError"),
        version = version to actions.version,
        load = { session.envelope(AdvancedTools.BASE + "/policy-targets").rows("data") },
    ) { targets ->
        if (targets.isEmpty()) NessieEmptyState(session.adminText("workflowTools.access.noEditableAgents"))
        else {
            AdvancedText(
                session.adminText(
                    "workflowTools.access.explicitCount",
                    "granted" to copy.number(targets.count { AdvancedToolHold(tool, it, research).held }),
                    "total" to copy.number(targets.size),
                ),
                color = NessieColorRole.Ink,
            )
            AdvancedText(session.adminText("workflowTools.access.explicitHelp"))
            AdvancedPages(session, targets, { it.id }) { target ->
                AgentAccess(session, actions, tool, target, AdvancedToolHold(tool, target, research))
            }
        }
    }
}

@Composable
private fun AgentAccess(
    session: AdminSession, actions: AdvancedActions, tool: JSONObject, target: JSONObject, hold: AdvancedToolHold,
) {
    val reason = when {
        hold.always -> session.adminText("workflowTools.access.personalAssistantAlwaysHeld")
        hold.managed -> session.adminText("workflowTools.access.managedTitle")
        else -> null
    }
    NessieSwitchRow(
        target.text("name"), hold.held,
        { enabled ->
            if (reason == null) actions.run(
                target.id, session.adminText("workflowTools.access.grantError"), exactly = true,
            ) {
                session.patch(
                    AdvancedTools.BASE + "/" + segment(tool.id) + "/policy-targets/" + segment(target.id),
                    JSONObject().put("enabled", enabled),
                )
                actions.refresh()
            }
        },
        detail = listOf(
            if (hold.assistant) session.adminText("workflowTools.access.personalAssistant") else "",
            target.text("role"),
        ).filter { it.isNotEmpty() }.joinToString(" · ").ifEmpty { null },
        isBusy = actions.busy == target.id, lockedReason = reason,
    )
}
