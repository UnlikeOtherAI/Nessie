package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val FEEDBACK = "/api/v1/billing-platform/ops/tool-feedback"
private const val FEEDBACK_PAGE = "/admin/advanced/tool-feedback"

private data class AdvancedFeedbackFilters(
    val query: String = "", val tool: String = "", val status: String = "all", val sort: String = "newest",
    val page: Int = 1, val limit: Int = 25,
) {
    fun path(group: String): String = advancedPath(
        FEEDBACK, "query" to query, "tool" to tool, "status" to status, "sort" to sort, "similarTo" to group,
        "page" to page.toString(), "limit" to limit.toString(),
    )

    fun narrows(group: String): Boolean =
        query.isNotEmpty() || tool.isNotEmpty() || status != "all" || group.isNotEmpty()
}

private fun summary(session: AdminSession, report: JSONObject): String =
    report.advancedStrings("tools").joinToString(", ") + " · " +
        session.adminText("toolFeedback." + report.text("embeddingStatus"))

/** What agents reported about procedures that were hard to find or to use, across this installation. */
@Composable
internal fun AdvancedToolFeedbackScreen(session: AdminSession) {
    val group = session.query["similarTo"].orEmpty()
    var version by remember { mutableIntStateOf(0) }
    var filters by remember {
        mutableStateOf(AdvancedFeedbackFilters(sort = if (group.isEmpty()) "newest" else "similarity"))
    }
    AdminScreen(session.page, session.adminText("toolFeedback.title"), onRefresh = { version++ }) {
        AdvancedText(session.adminText("toolFeedback.description"))
        if (group.isNotEmpty()) Similar(session, group, version)
        Filters(session, group, filters) { filters = it }
        val address = filters.path(group)
        AdvancedRead(
            session, address, session.adminText("toolFeedback.loadError"), version = version,
            load = { session.get(address) },
        ) { found -> Reports(session, group, filters, found) { filters = it } }
    }
}

@Composable
private fun Similar(session: AdminSession, group: String, version: Int) {
    AdvancedRead(
        session, group, session.adminText("toolFeedback.loadError"), version = version,
        load = { session.get(FEEDBACK + "/" + segment(group)) },
    ) { report ->
        NessieSection {
            NessieListRow(
                session.adminText("toolFeedback.groupOf"), subtitle = report.text("title"), subtitleLines = 4,
            )
        }
    }
    AdvancedText(session.adminText("toolFeedback.groupExplanation"))
    AdvancedButton(session.adminText("toolFeedback.allReports")) { session.open(FEEDBACK_PAGE) }
}

@Composable
private fun Filters(
    session: AdminSession, group: String, filters: AdvancedFeedbackFilters, change: (AdvancedFeedbackFilters) -> Unit,
) {
    var typed by remember { mutableStateOf(filters.query) }
    var typedTool by remember { mutableStateOf(filters.tool) }
    AdvancedInput(
        if (group.isEmpty()) session.adminText("toolFeedback.search") else session.adminText("toolFeedback.searchText"),
        typed, { typed = it.take(500) }, placeholder = session.adminText("toolFeedback.searchPlaceholder"),
    )
    AdvancedInput(
        session.adminText("toolFeedback.tool"), typedTool, { typedTool = it.take(100) },
        placeholder = session.adminText("toolFeedback.toolPlaceholder"), code = true,
    )
    AdvancedButton(session.adminText("agents.mailbox.searchButton"), icon = NessieIconName.Search) {
        val query = typed.trim()
        val sort = when {
            group.isNotEmpty() || filters.query.isEmpty() == query.isEmpty() -> filters.sort
            query.isEmpty() -> "newest"
            else -> "similarity"
        }
        change(filters.copy(query = query, tool = typedTool.trim(), sort = sort, page = 1))
    }
    AdvancedChoice(
        session.adminText("toolFeedback.indexing"), filters.status, { change(filters.copy(status = it, page = 1)) },
        listOf("all", "indexed", "pending", "failed").map { NessieOption(it, session.adminText("toolFeedback." + it)) },
    )
    val sorts = listOf("newest", "oldest") +
        if (filters.query.isEmpty() && group.isEmpty()) emptyList() else listOf("similarity")
    AdvancedChoice(
        session.adminText("toolFeedback.sort"), filters.sort, { change(filters.copy(sort = it, page = 1)) },
        sorts.map { NessieOption(it, session.adminText("toolFeedback." + it)) },
    )
}

@Composable
private fun Reports(
    session: AdminSession, group: String, filters: AdvancedFeedbackFilters, found: JSONObject,
    change: (AdvancedFeedbackFilters) -> Unit,
) {
    val copy = rememberAdvancedCopy(session)
    val rows = found.rows("reports")
    val total = found.advancedCount("total")
    val byMeaning = filters.query.isNotEmpty() || group.isNotEmpty() || filters.sort == "similarity"
    if (byMeaning && !found.optBoolean("semanticAvailable"))
        AdvancedNotice(session.adminText("toolFeedback.semanticUnavailable"), tone = NessieTone.Warning)
    if (rows.isEmpty()) {
        NessieEmptyState(
            if (filters.narrows(group)) session.adminText("toolFeedback.emptyFiltered")
            else session.adminText("toolFeedback.empty"),
        )
        return
    }
    NessieSection(footer = session.adminText("toolFeedback.indexingExplanation")) {
        rows.forEach { report ->
            key(report.id) {
                val match = report.advancedNumber("similarity")?.let {
                    session.adminText("toolFeedback.match") + " " + copy.number(it, 2)
                }
                NessieListRow(
                    report.text("title"), subtitleLines = 3, meta = copy.day(report.text("createdAt")),
                    subtitle = listOfNotNull(summary(session, report), match).joinToString(" · "),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open(FEEDBACK_PAGE + "/" + segment(report.id)) },
                )
            }
        }
    }
    AdminPager(
        session, filters.page, maxOf(1, (total + filters.limit - 1) / filters.limit), total, filters.limit,
        onPage = { change(filters.copy(page = it)) }, onPageSize = { change(filters.copy(limit = it, page = 1)) },
    )
}

/** One report, whole, and where it came from. The ids are for finding the run, so they can be copied. */
@Composable
internal fun AdvancedFeedbackReport(session: AdminSession, id: String) {
    var version by remember { mutableIntStateOf(0) }
    AdminScreen(session.page, session.adminText("toolFeedback.report"), onRefresh = { version++ }) {
        AdvancedRead(
            session, id, session.adminText("toolFeedback.loadError"), version = version,
            load = { session.get(FEEDBACK + "/" + segment(id)) },
        ) { report ->
            NessieSection {
                NessieListRow(
                    report.text("title"), subtitle = summary(session, report), titleLines = 8, subtitleLines = 4,
                )
            }
            if (report.text("embeddingStatus") == "indexed") AdvancedButton(
                session.adminText("toolFeedback.showGroup"), variant = NessieButtonVariant.Primary,
            ) { session.open(advancedPath(FEEDBACK_PAGE, "similarTo" to id, "sort" to "similarity")) }
            listOf("expected", "discovered", "effort", "suggestedFix").forEach { part ->
                key(part) {
                    if (report.text(part).isNotEmpty()) {
                        NessieSectionHeader(session.adminText("toolFeedback." + part))
                        AdvancedText(report.text(part), NessieTextRole.Body, NessieColorRole.Ink)
                    }
                }
            }
            ReportSource(session, report)
        }
    }
}

@Composable
private fun ReportSource(session: AdminSession, report: JSONObject) {
    NessieSectionHeader(session.adminText("toolFeedback.provenance"))
    AdvancedText(session.adminText("toolFeedback.provenanceExplanation"))
    listOf("teamId", "userId", "agentId", "runId", "voiceSessionId", "organizationId")
        .filter { it != "voiceSessionId" || report.text(it).isNotEmpty() }
        .forEach { name ->
            key(name) {
                val label = session.adminText("toolFeedback." + name)
                val value = report.text(name)
                if (value.isNotEmpty()) AdvancedCopyField(session, label, value)
                else NessieSection {
                    NessieValueRow(
                        label,
                        when (name) {
                            "userId" -> session.adminText("toolFeedback.noRequester")
                            "teamId" -> session.adminText("toolFeedback.noTeam")
                            else -> session.adminText("toolFeedback.notApplicable")
                        },
                    )
                }
            }
        }
}
