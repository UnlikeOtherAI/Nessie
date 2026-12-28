package works.nessie.chat

import java.text.Collator
import org.json.JSONObject

/** One tool an agent may hold, whoever offers it. */
internal data class AdminAgentTool(
    val key: String,
    val label: String,
    val detail: String,
    /** The tool's own name, shown beside its label. */
    val code: String = "",
    val builtIn: Boolean = true,
    val defaultEnabled: Boolean = true,
    /** Off until it is granted, where the others are on until they are refused. */
    val allowMode: Boolean = false,
    val group: String = "other",
    val guarded: Boolean = false,
    val entry: String = "",
    val locked: Boolean = false,
    val projectOnly: Boolean = false,
    val crm: Crm? = null,
) {
    /** What DeepCRM says about a tool of its own. */
    data class Crm(val explicit: Boolean, val stale: Boolean, val instance: String)

    /** The tool as the grants name it. */
    val grant: String get() = entry.ifEmpty { key }

    fun matches(search: String): Boolean =
        listOf(label, key, code, detail).any { it.contains(search, ignoreCase = true) }

    companion object {
        /** Granted by a customer channel's own page, never here. */
        val channelGranted = setOf("clients_services", "clients_service_request", "clients_record")
    }
}

/** Tools that belong together. A DeepCRM section holds parts of its own. */
internal data class AdminAgentToolGroup(
    val id: String, val title: String, val detail: String = "", val tools: List<AdminAgentTool>,
    val parts: List<AdminAgentToolGroup>? = null,
) {
    fun removing(key: String): AdminAgentToolGroup? {
        val kept = tools.filter { it.key != key }
        return if (kept.isEmpty()) null else copy(tools = kept, parts = parts?.mapNotNull { it.removing(key) })
    }

    fun narrowed(search: String): AdminAgentToolGroup? {
        val found = parts?.mapNotNull { it.narrowed(search) }
        val kept = found?.flatMap { it.tools } ?: tools.filter { it.matches(search) }
        return if (kept.isEmpty()) null else copy(tools = kept, parts = found)
    }
}

/** Which tools are on, by the agent's policy and by the ticket access that brings others with it. */
internal object AdminAgentToolPolicy {
    private val inheritedReads = setOf("ticket_checklist_read", "ticket_evals_read")
    private val inheritedWrites = setOf(
        "ticket_checklist_apply", "ticket_checklist_step_update", "ticket_evals_update", "ticket_verify_live",
        "ticket_dependencies_update",
    )
    private val writeGrants = listOf(
        "ticket_create", "ticket_update", "ticket_assign", "ticket_move", "ticket_transition", "ticket_comment_add",
        "ticket_comment_update", "ticket_comment_delete", "ticket_attachment_add", "ticket_document_link_add",
        "ticket_attachment_remove", "ticket_label_create", "ticket_iteration_set", "ticket_archive_done",
        "ticket_board_create",
    )
    private val readGrants = listOf(
        "ticket_list", "ticket_read", "ticket_board_read", "ticket_search", "ticket_search_remote",
        "ticket_people_read", "ticket_labels_read", "ticket_comment_list", "ticket_attachment_list",
        "ticket_fields_read",
    )

    fun of(value: JSONObject): Map<String, Boolean> =
        value.keys().asSequence().filter { !value.isNull(it) }.associateWith { value.optBoolean(it) }

    private fun inherits(key: String) = key in inheritedReads || key in inheritedWrites

    private fun inherited(key: String, policy: Map<String, Boolean>): Boolean? {
        policy[key]?.let { return it }
        if (!inherits(key)) return null
        val grants = if (key in inheritedReads) writeGrants + readGrants else writeGrants
        return if (grants.any { policy[it] == true }) true else null
    }

    fun isOn(tool: AdminAgentTool, policy: Map<String, Boolean>): Boolean =
        inherited(tool.key, policy) ?: tool.defaultEnabled

    /** Comes with the ticket tools that are on, so it has no switch of its own. */
    fun isIncluded(tool: AdminAgentTool, policy: Map<String, Boolean>): Boolean =
        tool.builtIn && inherits(tool.key) && policy[tool.key] != false &&
            inherited(tool.key, policy - tool.key) == true

    fun canMove(tool: AdminAgentTool, policy: Map<String, Boolean>): Boolean =
        !tool.locked && !isIncluded(tool, policy)

    /** A restored choice cannot be encoded until its tool is known. */
    fun forCreation(catalog: AdminAgentToolCatalog?, state: Map<String, Boolean>): Map<String, Boolean>? {
        if (catalog == null) return if (state.isEmpty()) emptyMap() else null
        return build(catalog.tools, state)
    }

    /** Only what differs from how a tool comes: grants, and refusals. */
    fun build(tools: List<AdminAgentTool>, state: Map<String, Boolean>): Map<String, Boolean> = buildMap {
        for (tool in tools) {
            val on = state[tool.key] ?: tool.defaultEnabled
            if (tool.allowMode && on) put(tool.key, true)
            if (!tool.allowMode && !on) put(tool.key, false)
        }
    }
}

/** The tools an agent's page may draw, read from the tool list, the app registry and DeepCRM. */
internal class AdminAgentToolCatalog(
    val tools: List<AdminAgentTool>,
    val groups: List<AdminAgentToolGroup>,
    val crmTools: List<AdminAgentTool> = emptyList(),
    val isAdvertising: Boolean = false,
) {
    val ordinary: List<AdminAgentTool>
        get() = tools.filter { !it.guarded } + crmTools.filter { it.crm?.explicit == false }

    /** A saved policy bit can outlive the grant. DeepCRM rows start at their live defaultEnabled verdict. */
    fun openingPolicy(policy: Map<String, Boolean>): Map<String, Boolean> = policy - crmTools.map { it.key }.toSet()

    fun retireCrmTool(key: String): AdminAgentToolCatalog = AdminAgentToolCatalog(
        tools, groups.mapNotNull { it.removing(key) }, crmTools.filter { it.key != key }, isAdvertising,
    )

    /** Resolve a complete selection only after the visible catalogue arrives. Never offer a protected grant. */
    fun review(
        selection: Set<String>?, toggles: Map<String, Boolean>, current: Map<String, Boolean>,
    ): Map<String, Boolean> {
        val offered = ordinary.filter { it.key !in AdminAgentAdvertising.names }
        if (selection != null && !offered.map { it.key }.toSet().containsAll(selection)) return emptyMap()
        return buildMap {
            for (tool in offered) {
                if (!AdminAgentToolPolicy.canMove(tool, current)) continue
                val on = toggles[tool.key] ?: selection?.contains(tool.key) ?: continue
                if (on != AdminAgentToolPolicy.isOn(tool, current)) put(tool.key, on)
            }
        }
    }

    /** Puts DeepCRM's own sections before the connected apps. */
    fun withCrm(session: AdminSession, answer: JSONObject): AdminAgentToolCatalog {
        val teams = answer.rows("teams")
        val mayGrant = answer.optBoolean("viewerCanGrant")
        val sections = teams.map { team ->
            val id = "deep-crm-" + team.text("teamId")
            val parts = team.rows("groups").sortedBy { it.agentWhole("order") }.map { group ->
                AdminAgentToolGroup(id + "-" + group.id, group.text("label"),
                    tools = group.rows("tools").map { crm(it, team.text("instanceId"), mayGrant) })
            }
            AdminAgentToolGroup(
                id, if (teams.size == 1) "DeepCRM" else "DeepCRM · " + team.text("teamName"),
                session.adminText("agents.deepCrm.sectionDescription"), parts.flatMap { it.tools }, parts,
            )
        }
        val place = groups.indexOfFirst { it.id == "connectors" || it.id == "other" }.takeIf { it >= 0 } ?: groups.size
        val all = groups.take(place) + sections + groups.drop(place)
        return AdminAgentToolCatalog(tools, all, sections.flatMap { it.tools }, isAdvertising)
    }

    /** The hired advertising agent holds AdGoes operations in place of the connected apps. */
    fun forAdvertising(session: AdminSession): AdminAgentToolCatalog {
        val operations = AdminAgentAdvertising.operations(session)
        val kept = groups.filter { group -> group.tools.any { it.builtIn } }
        return AdminAgentToolCatalog(
            tools.filter { it.builtIn } + operations,
            kept + AdminAgentToolGroup("adgoes", "AdGoes.live", tools = operations), crmTools, true,
        )
    }

    companion object {
        private val order = listOf(
            "conversation", "channels", "knowledge", "files", "spreadsheets", "tables", "web", "browser",
            "email-calendar", "agent-mailbox", "clients", "social", "newsletter", "calls", "scheduling", "todos",
            "projects", "agents", "apps", "executors", "coding-sessions", "dashboards", "workflows", "team",
            "connectors", "other",
        )

        /** Where the tools of an agent that people configure come from. */
        fun shared(
            session: AdminSession, builtIns: List<JSONObject>, registry: List<JSONObject>, admin: Boolean,
        ): AdminAgentToolCatalog {
            val entries = registry
                .filter { it.optBoolean("builtin") && it.optBoolean("requiresExplicitGrant") }
                .filter { it.text("source") != "executor" }
                .associate { it.text("toolId") to it.id }
            val own = builtIns.mapNotNull { row ->
                val project = row.optBoolean("projectDelegatedOnly")
                val guarded = row.optBoolean("requiresExplicitGrant")
                val entry = entries[row.id]
                when {
                    row.opt("builtin") == false || row.opt("enabled") == false -> null
                    row.optBoolean("personalAssistantOnly") && !project -> null
                    guarded && (!admin || entry == null) -> null
                    else -> builtIn(row).copy(
                        defaultEnabled = !guarded && !project, allowMode = guarded || project, projectOnly = project,
                        locked = row.id in AdminAgentTool.channelGranted, guarded = guarded,
                        entry = if (guarded) entry.orEmpty() else "",
                    )
                }
            }
            return of(session, own + if (admin) registry.mapNotNull(::connector) else emptyList())
        }

        /** The Personal Assistant holds every tool meant for it, so its list only says so. */
        fun personal(session: AdminSession, builtIns: List<JSONObject>, todos: Boolean): AdminAgentToolCatalog =
            of(session, builtIns
                .filter { it.optBoolean("heldByPersonalAssistant") && it.opt("enabled") != false }
                .map { builtIn(it).copy(defaultEnabled = todos || it.text("category") != "todos") })

        private fun of(session: AdminSession, tools: List<AdminAgentTool>): AdminAgentToolCatalog {
            val sorted = tools.groupBy { it.group }
            val collator = Collator.getInstance(session.page.copy.locale)
            val groups = order.mapNotNull { id ->
                val own = sorted[id] ?: return@mapNotNull null
                AdminAgentToolGroup(
                    id, session.adminText("agents.overhaul.toolCategories.${id}.label"),
                    session.adminText("agents.overhaul.toolCategories.${id}.description"),
                    own.sortedWith { left, right -> collator.compare(left.label, right.label) },
                )
            }
            return AdminAgentToolCatalog(tools, groups)
        }

        private fun builtIn(row: JSONObject): AdminAgentTool = AdminAgentTool(
            row.id, row.text("label"), row.text("description"), code = row.id,
            group = row.text("category").takeIf { it in order.dropLast(2) } ?: "other",
        )

        private fun connector(row: JSONObject): AdminAgentTool? {
            val offered = !row.optBoolean("builtin") && row.optBoolean("enabled") && row.text("status") == "active"
            // A person's own app reaches only that person's runs, so its grant is not asked for here.
            val personal = row.text("scopeKey").split(':').getOrNull(2) == "user"
            if (!offered || row.text("managedProductSlug") == "deep-crm") return null
            if (row.optBoolean("requiresExplicitGrant") && !personal) return null
            return AdminAgentTool(
                row.id, row.text("label"), row.text("description"), builtIn = false, group = "connectors",
            )
        }

        private fun crm(row: JSONObject, instance: String, mayGrant: Boolean): AdminAgentTool {
            val explicit = row.text("access") == "explicit"
            return AdminAgentTool(
                row.text("registryEntryId"), row.text("name"), row.text("description"), row.text("exposedName"),
                builtIn = false, defaultEnabled = row.optBoolean("enabled"), allowMode = explicit,
                locked = explicit && !mayGrant,
                crm = AdminAgentTool.Crm(explicit, row.optBoolean("stale"), instance),
            )
        }
    }
}

/** The operations of AdGoes.live a hired advertising agent may be given. */
internal object AdminAgentAdvertising {
    private val reads = listOf(
        "workspace_get", "projects_list", "provider_capabilities", "draft_geography", "project_get", "campaigns_list",
        "campaign_get", "settings_get", "budget_history", "ads_list", "ad_get", "targeting_get", "launch_readiness",
        "report_performance", "platform_accounts_list", "deployment_get", "ad_performance", "budget_ledger",
        "budget_export", "audit_decisions_list", "audit_decision_get", "alerts_list", "replacement_targeting_get",
        "provider_options", "deployment_market_check", "deployment_budget_terms", "assets_list", "asset_get",
        "team_alerts_list", "team_audit_decisions_list", "team_audit_decision_get",
    )
    private val writes = listOf(
        "project_create", "team_alert_acknowledge", "project_update", "campaign_create", "campaign_update",
        "campaign_details_update", "campaign_copy_update", "settings_update", "ad_create", "creative_update",
        "targeting_set", "targeting_approve", "ad_review", "platform_account_connect", "platform_account_disconnect",
        "deploy_paused_ad", "deployment_refresh", "deployment_set_status", "deployment_update_budget",
        "alert_acknowledge", "replacement_create", "replacement_targeting_set", "replacement_targeting_approve",
        "asset_upload_begin",
    )

    val names: Set<String> = (reads + writes).map { "adgoes_$it" }.toSet()

    fun operations(session: AdminSession): List<AdminAgentTool> =
        reads.map { operation(session, it, session.adminText("recruits.advertising.read")) } +
            writes.map { operation(session, it, session.adminText("recruits.advertising.writeApproval")) }

    private fun operation(session: AdminSession, name: String, detail: String): AdminAgentTool {
        val key = "adgoes_$name"
        return AdminAgentTool(
            key, session.adminText("recruits.advertising.operations.${key}"), detail, key, builtIn = false,
            group = "adgoes",
        )
    }
}
