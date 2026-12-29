package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Which kinds of session Dev lists here. Everything stays off until the server says otherwise. */
@Composable
private fun devOtherSessions(session: PageSession): Boolean {
    val path = "$DEV_API/features"
    return devSnapshotRead(session, path, 0) { session.get(path) }.value?.optBoolean("otherSessions") == true
}

/** The coding sessions of one computer or of every one. T3 Code's are the list; what Codex, Claude and
 * terminals reported, and starting one of those, only come with the `other_coding_sessions` flag. */
@Composable
internal fun DevCatalog(session: PageSession, actions: PageActions, machine: String? = null) {
    val others = devOtherSessions(session)
    if (others && machine != null) DevStart(session, machine)
    if (others) DevReportedSessions(session, actions, machine)
    else {
        NessieSectionHeader(session.dev("nav.t3Sessions"))
        DevT3Sessions(session, machine, actions)
    }
}

@Composable
private fun DevReportedSessions(session: PageSession, actions: PageActions, machine: String?) {
    var source by remember(machine, session.route.address) { mutableStateOf(session.uri.getQueryParameter("source")
        ?.takeIf { it in setOf("all", "codex", "claude", "t3") } ?: "all") }
    DevChoice(session.dev("executors.catalog.source"), source, listOf("all", "t3", "codex", "claude")
        .map { it to session.dev("executors.catalog.sources.$it") }, true) { next ->
        if (session.uri.path == "/admin/computers/sessions") {
            if (next != source) session.open(if (next == "all") "/admin/computers/sessions"
                else "/admin/computers/sessions?source=$next")
        } else source = next
    }
    if (source in setOf("all", "t3")) DevT3Sessions(session, machine, actions)
    if (source == "t3") return
    fun address(provider: String = "", cursor: String = "") =
        cardQuery("/api/v1/executors/executor-sessions/catalog", "source" to source, "limit" to "100",
            "executorId" to machine.orEmpty(), "pageSource" to provider, "cursor" to cursor)
    val read = devRead(session, address(), actions)
    DevReadResult(session, read, actions, "work.loadError") { data ->
        val reported = data.rows("sections").filter { it.text("availability") == "reported" }
        if (source != "all" && reported.all { it.rows("rows").isEmpty() }) {
            NessieNotice(session.dev("executors.catalog.emptyReported"))
        }
        reported.filter { it.rows("rows").isNotEmpty() }
            .forEach { section ->
                val provider = section.text("source")
                key(machine, source, provider) {
                    val pages = remember { mutableStateListOf<String>() }
                    NessieSection(title = session.devWord("executors.catalog.sources", provider)) {
                        val seen = mutableSetOf<String>()
                        @Composable fun page(rows: JSONObject, index: Int) {
                            for (row in devReportedOrder(rows.rows("rows"))) {
                                val computer = segment(row.text("executorId"))
                                val identifier = segment(row.text("sessionId"))
                                val target = if (session.uri.pathSegments.firstOrNull() == "admin")
                                    "/admin/computers/$computer/sessions/$identifier" else "/dev/$computer/$identifier"
                                val path = "$target?source=${segment(provider)}"
                                if (!seen.add(path)) continue
                                val (word, tone) = devReportedStanding(session, row, provider)
                                NessieListRow(row.text("title"), subtitle = devDetails(
                                    if (machine == null) row.text("executorLabel") else "",
                                    session.devWord("executors.catalog.sources", provider),
                                    session.dev(
                                        if (row.optBoolean("shared")) "executors.sessions.shared"
                                        else "executors.sessions.yours")),
                                    meta = session.copy.date(row.text("updatedAt")),
                                    accessory = NessieRowAccessory.Pill(word, tone),
                                    isEmphasized = row.obj("pending").optBoolean("answerable") &&
                                        !row.optBoolean("shared"),
                                    onClick = { session.open(path) })
                            }
                            val cursor = rows.text("nextCursor")
                            if (cursor.isNotBlank() && index == pages.size && cursor !in pages) {
                                NessieButton(session.dev("executors.catalog.more"), onClick = { pages.add(cursor) })
                            }
                        }
                        page(section, 0)
                        pages.forEachIndexed { index, cursor ->
                            val extra = devRead(session, address(provider, cursor), actions)
                            DevReadResult(session, extra, actions, "work.loadError") { more ->
                                more.rows("sections").find { it.text("source") == provider }?.let { page(it, index + 1) }
                            }
                        }
                    }
                }
            }
    }
}

private fun devFinished(row: JSONObject) = row.text("status") in setOf("closed", "failed", "interrupted")

/** Waiting on the reader first, longest first; then what runs; then the rest, newest report first. */
private fun devReportedOrder(rows: List<JSONObject>): List<JSONObject> {
    fun rank(row: JSONObject): Int {
        val pending = row.optJSONObject("pending")
        val working = !devFinished(row) && (pending != null || row.text("status") in setOf("starting", "working"))
        return when {
            !working -> 3
            pending == null -> 2
            pending.optBoolean("answerable") && !row.optBoolean("shared") -> 0
            else -> 1
        }
    }
    return rows.sortedWith(Comparator { left, right ->
        val first = rank(left)
        val second = rank(right)
        when {
            first != second -> first.compareTo(second)
            first < 2 -> left.obj("pending").text("since").compareTo(right.obj("pending").text("since"))
            else -> right.text("updatedAt").compareTo(left.text("updatedAt"))
        }
    })
}

/** What a reported session waits on, or else its state. */
private fun devReportedStanding(session: PageSession, row: JSONObject, provider: String): Pair<String, NessieTone> {
    val pending = row.optJSONObject("pending")
    if (pending != null && !devFinished(row)) {
        return if (pending.optBoolean("answerable")) {
            session.dev("row.pending." + pending.text("kind")) to
                if (row.optBoolean("shared")) NessieTone.Neutral else NessieTone.Warning
        } else session.dev(
            "row.pendingElsewhere", "program" to session.devWord("executors.catalog.sources", provider),
        ) to NessieTone.Neutral
    }
    val status = row.text("status")
    return session.dev("statusSentences.session.$status.label") to when (status) {
        "failed" -> NessieTone.Danger
        "interrupted" -> NessieTone.Warning
        "waiting_for_input" -> NessieTone.Info
        "working" -> NessieTone.Accent
        else -> NessieTone.Neutral
    }
}

@Composable
internal fun DevMachineTabs(session: PageSession, machine: String?, view: String) {
    val choices = if (machine == null) listOf("capacity" to session.dev("machines.view.capacity"),
        "builds" to session.dev("machines.columns.builds")) else listOf(
        "sessions" to session.dev("native.machine.sessions"), "availability" to session.dev("availability.tab"))
    DevChoice(session.dev("machines.views"), view, choices + ("monitor" to session.dev("machines.view.monitor")), true) {
        if (it != view) session.open(if (machine == null) "/dev/machines?view=$it" else "/dev/computers/${segment(machine)}?view=$it")
    }
}
