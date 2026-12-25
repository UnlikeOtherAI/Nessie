package works.nessie.chat

import androidx.compose.runtime.*
import java.text.Collator
import org.json.JSONObject
import works.nessie.ui.*

/** The words and the rules of the tools of the registry. */
internal class AdvancedTools(private val session: AdminSession) {
    /** Built-in ticket tools are written in English on the server; people read them in their own language. */
    fun words(tool: JSONObject): Pair<String, String> {
        val name = if (tool.optBoolean("builtin")) tool.text("toolId") else ""
        return when (name) {
            "clients_support_report" -> session.adminText("workflowTools.tickets.support") to
                session.adminText("workflowTools.tickets.supportDescription")
            "ticket_search" -> session.adminText("workflowTools.tickets.search") to
                session.adminText("workflowTools.tickets.searchDescription")
            "ticket_document_link_add" -> session.adminText("workflowTools.tickets.link") to
                session.adminText("workflowTools.tickets.linkDescription")
            else -> tool.text("label") to tool.text("description")
        }
    }

    fun label(tool: JSONObject): String = words(tool).first

    fun kind(tool: JSONObject): String {
        val source = when (val raw = tool.text("source")) {
            "mcp-remote" -> "mcp"
            "interactive-session" -> "session"
            else -> raw
        }
        return session.adminText("workflowTools.badge.source." + source) + " · " +
            session.adminText("workflowTools.transport." + tool.text("transport"))
    }

    fun status(tool: JSONObject): NessieRowAccessory = when (tool.text("status")) {
        "pending_review" ->
            NessieRowAccessory.Pill(session.adminText("workflowTools.status.pendingReview"), NessieTone.Warning)
        "active" -> NessieRowAccessory.Pill(session.adminText("workflowTools.status.active"), NessieTone.Success)
        else -> NessieRowAccessory.Pill(session.adminText("workflowTools.status.disabled"), NessieTone.Neutral)
    }

    companion object {
        const val BASE = "/api/v1/integrations/mcp/tools"

        fun reviewable(tool: JSONObject): Boolean =
            !tool.optBoolean("builtin") && !tool.isNull("mcpInstanceId") && tool.isNull("managedProductSlug")
    }
}

private val SOURCES = listOf("all", "builtin", "custom", "mcp-remote", "interactive-session")
private val STATUSES = listOf("active", "pending_review", "disabled")

/** Every tool an agent can be given, the review of the ones a connector brought, and the end of the team. */
@Composable
internal fun AdvancedToolsScreen(session: AdminSession) {
    val actions = rememberAdvancedActions(session)
    val asked = session.query["source"].orEmpty()
    var source by remember { mutableStateOf(if (asked in SOURCES || asked == "danger") asked else "all") }
    var danger by remember { mutableStateOf(false) }
    val viewer = session.viewer
    LaunchedEffect(actions.version) {
        if (viewer.isUoa && viewer.teamId.isNotEmpty()) {
            val path = "/api/v1/identity/teams/" + segment(viewer.teamId) + "/archive/access"
            danger = advancedQuietly { session.get(path) }.optBoolean("visible")
        }
    }
    AdminScreen(
        session.page, session.adminText("workflowTools.page.advanced"), onRefresh = { actions.refresh() },
    ) {
        AdvancedChoice(
            session.adminText("workflowTools.page.filterSource"), source, { source = it },
            (if (danger) SOURCES + "danger" else SOURCES).map { NessieOption(it, sourceName(session, it)) },
        )
        if (source == "danger") AdvancedArchiveTeam(session, actions.version)
        else if (viewer.isOwnerOrAdmin) {
            if ("deepWaterInstance" in session.query) AdvancedResearch(session, actions.version)
            Registry(session, actions, source)
        } else NessieEmptyState(session.adminText("common.adminAccessRequired"))
    }
}

private fun sourceName(session: AdminSession, source: String): String = when (source) {
    "builtin" -> session.adminText("workflowTools.source.builtin")
    "custom" -> session.adminText("workflowTools.source.custom")
    "mcp-remote" -> session.adminText("shell.adminNav.adminNavigation.items.apps")
    "interactive-session" -> session.adminText("workflowTools.source.session")
    "danger" -> session.adminText("settings.danger.title")
    else -> session.adminText("workflowTools.source.all")
}

@Composable
private fun Registry(session: AdminSession, actions: AdvancedActions, source: String) {
    var status by remember {
        mutableStateOf(session.query["status"]?.takeIf { it in STATUSES } ?: "all")
    }
    var search by remember { mutableStateOf(session.query["search"].orEmpty()) }
    NessiePageMargin {
        NessieSearchField(
            search, { search = it }, placeholder = session.adminText("workflowTools.page.searchPlaceholder"),
        )
    }
    AdvancedChoice(
        session.adminText("workflowTools.page.filterStatus"), status, { status = it },
        listOf(
            NessieOption("all", session.adminText("workflowTools.status.any")),
            NessieOption("active", session.adminText("workflowTools.status.active")),
            NessieOption("pending_review", session.adminText("workflowTools.status.pendingReview")),
            NessieOption("disabled", session.adminText("workflowTools.status.disabled")),
        ),
    )
    val path = advancedPath(
        AdvancedTools.BASE, "source" to source.takeIf { it != "all" }, "status" to status.takeIf { it != "all" },
    )
    AdvancedRead(
        session, path, session.adminText("workflowTools.detail.loadToolsError"), version = actions.version,
        load = { session.envelope(path).rows("data") },
    ) { tools -> ToolList(session, actions, tools, search, "$path|$search") }
}

@Composable
private fun ToolList(
    session: AdminSession, actions: AdvancedActions, tools: List<JSONObject>, search: String, filters: String,
) {
    val rules = remember(session) { AdvancedTools(session) }
    var tag by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf(setOf<String>()) }
    val tags = (tools.flatMap { it.advancedStrings("tags") } + tag).filter { it.isNotEmpty() }.distinct().sorted()
    val shown = narrowed(session, rules, tools, search.trim(), tag)
    if (tags.isNotEmpty()) AdvancedChoice(
        session.adminText("workflowTools.page.filterTag"), tag, { tag = it },
        listOf(NessieOption("", session.adminText("workflowTools.page.allTags"))) + tags.map { NessieOption(it, it) },
    )
    if (shown.isEmpty()) {
        NessieEmptyState(
            if (tools.isEmpty()) session.adminText("workflowTools.page.emptyRegistry")
            else session.adminText("workflowTools.page.noMatches"),
        )
        return
    }
    val reviewable = shown.filter { AdvancedTools.reviewable(it) }
    if (reviewable.isNotEmpty()) ToolReview(session, actions, rules, reviewable, chosen) { chosen = it }
    key("$filters|$tag") {
        AdvancedPages(
            session, shown, { it.id }, title = session.adminText("workflowTools.page.registryTitle"),
        ) { tool ->
            val (label, detail) = rules.words(tool)
            NessieListRow(
                label, subtitleLines = 7, accessory = rules.status(tool),
                subtitle = listOf(
                    rules.kind(tool), tool.text("toolId"), detail, tool.advancedStrings("tags").joinToString(", "),
                ).filter { it.isNotEmpty() }.joinToString("\n"),
                onClick = { session.open("/admin/advanced/tools/" + segment(tool.id)) },
            )
            if (AdvancedTools.reviewable(tool)) NessieChoiceRow(
                session.adminText("workflowTools.table.selectTool", "tool" to label), tool.id in chosen,
                { chosen = if (tool.id in chosen) chosen - tool.id else chosen + tool.id },
                kind = NessieChoiceKind.Multiple,
            )
        }
    }
}

private fun narrowed(
    session: AdminSession, rules: AdvancedTools, tools: List<JSONObject>, asked: String, tag: String,
): List<JSONObject> {
    val instance = session.query["instance"]
    val research = session.query["deepWaterInstance"]
    fun inResearch(tool: JSONObject): Boolean = when {
        research == null -> true
        tool.optBoolean("builtin") && tool.text("toolId") == "deep_water_run_update" -> true
        else -> research.isNotEmpty() && tool.text("managedProductSlug") == "deep-water" &&
            tool.text("mcpInstanceId") == research
    }
    return tools.filter { tool ->
        val (label, detail) = rules.words(tool)
        inResearch(tool) && (tag.isEmpty() || tag in tool.advancedStrings("tags")) &&
            (instance == null || instance.isNotEmpty() && tool.text("mcpInstanceId") == instance) &&
            listOf(label, tool.text("toolId"), detail).any { it.contains(asked, ignoreCase = true) }
    }.sortedWith(compareBy(Collator.getInstance(session.page.copy.locale)) { rules.label(it) })
}

@Composable
private fun ToolReview(
    session: AdminSession, actions: AdvancedActions, rules: AdvancedTools, reviewable: List<JSONObject>,
    chosen: Set<String>, onChange: (Set<String>) -> Unit,
) {
    val copy = rememberAdvancedCopy(session)
    var reviewing by remember { mutableStateOf(false) }
    val selected = reviewable.filter { it.id in chosen }
    val every = selected.size == reviewable.size
    NessieSection {
        NessieChoiceRow(
            session.adminText("workflowTools.review.selectAll"), every, {
                val all = reviewable.map { it.id }.toSet()
                onChange(if (every) chosen - all else chosen + all)
            },
            kind = NessieChoiceKind.Multiple,
        )
        if (selected.isNotEmpty()) {
            NessieListRow(
                session.adminText("workflowTools.review.selectedTitle"),
                subtitle = session.adminText(
                    "workflowTools.review.selectedCount", "selected" to copy.number(selected.size),
                    "total" to copy.number(reviewable.size),
                ),
                accessory = NessieRowAccessory.Chevron, onClick = { reviewing = true },
            )
            NessieListRow(
                session.adminText("workflowTools.review.clear"), onClick = { onChange(emptySet()) },
            )
        }
    }
    fun apply(next: String) {
        val body = JSONObject().put("status", next)
            .put("toolRegistryEntryIds", selected.map { it.id }.advancedArray())
        actions.run(next, session.adminText("workflowTools.review.batchError"), exactly = true) {
            session.post(AdvancedTools.BASE + "/status", body)
            reviewing = false
            onChange(emptySet())
            actions.refresh()
        }
    }
    NessieSheet(
        copy.adminCount("workflowTools.review.selectedHeading", selected.size), reviewing, { reviewing = false },
        size = NessieSheetSize.Large,
    ) {
        AdvancedText(selected.joinToString("\n") { rules.label(it) }, color = NessieColorRole.Ink)
        AdvancedNotice(
            session.adminText("workflowTools.review.help") + "\n" +
                session.adminText("workflowTools.review.disableHelp"),
            tone = NessieTone.Warning,
        )
        AdvancedOutcome(actions)
        AdvancedButton(
            if (actions.busy == "active") session.adminText("workflowTools.review.applying")
            else session.adminText("workflowTools.review.approveSelected"),
            variant = NessieButtonVariant.Primary, loading = actions.busy == "active", enabled = actions.busy == null,
        ) { apply("active") }
        AdvancedButton(
            session.adminText("workflowTools.review.disableSelected"), destructive = true,
            loading = actions.busy == "disabled", enabled = actions.busy == null,
        ) { apply("disabled") }
    }
}
