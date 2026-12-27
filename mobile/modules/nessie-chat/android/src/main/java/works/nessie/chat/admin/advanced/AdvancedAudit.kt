package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import java.text.ParseException
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

private const val TRAIL = "/api/v1/workflows/audit-log"

private fun calendarDay(date: Date): String = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(date)

/** What a person narrowed the trail to. Days are the person's own days, sent as instants. */
internal data class AdvancedAuditFilters(
    val outcome: String = "all", val actor: String = "", val action: String = "", val place: String = "",
    val from: Date? = null, val to: Date? = null,
) {
    val narrowed get() = this != AdvancedAuditFilters()

    val query: List<Pair<String, String?>>
        get() = listOf(
            "action" to action, "actorId" to actor, "from" to from?.let { wireTime(edge(it, false)) },
            "outcome" to outcome.takeIf { it != "all" },
            "projectId" to place.takeIf { it.startsWith("project:") }?.removePrefix("project:"),
            "teamId" to place.takeIf { it.startsWith("team:") }?.removePrefix("team:"),
            "to" to to?.let { wireTime(edge(it, true)) },
        )

    private fun edge(day: Date, end: Boolean): Date = Calendar.getInstance().apply {
        time = day
        set(Calendar.HOUR_OF_DAY, if (end) 23 else 0)
        set(Calendar.MINUTE, if (end) 59 else 0)
        set(Calendar.SECOND, if (end) 59 else 0)
        set(Calendar.MILLISECOND, if (end) 999 else 0)
    }.time

    companion object {
        fun of(query: Map<String, String>): AdvancedAuditFilters {
            val team = query["team"].orEmpty()
            val project = query["project"].orEmpty()
            return AdvancedAuditFilters(
                outcome = query["outcome"]?.takeIf { it in listOf("success", "denied", "error") } ?: "all",
                actor = query["actor"].orEmpty(), action = query["action"].orEmpty(),
                place = if (team.isNotEmpty()) "team:$team" else if (project.isNotEmpty()) "project:$project" else "",
                from = day(query["from"]), to = day(query["to"]),
            )
        }

        private fun day(raw: String?): Date? = try {
            raw?.let { SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).parse(it) }
        } catch (_: ParseException) {
            null
        }
    }
}

/** The machine words of the trail, said the way the rest of Nessie says them. */
internal class AdvancedAuditWords(private val session: AdminSession) {
    fun action(code: String): String {
        if (code == "site_agent.procedure_published") {
            return session.adminText("common.siteAgent.procedurePublished")
        }
        return code.split('.', '_').filter { it.isNotEmpty() }.joinToString(" ") { WORDS[it] ?: it }
            .replaceFirstChar { it.uppercaseChar() }.ifEmpty { code }
    }

    fun outcome(code: String): Pair<String, NessieTone> = when (code) {
        "success" -> session.adminText("operations.audit.succeeded") to NessieTone.Success
        "denied" -> session.adminText("operations.audit.refused") to NessieTone.Warning
        "error" -> session.adminText("operations.audit.failed") to NessieTone.Danger
        else -> code to NessieTone.Neutral
    }

    private companion object {
        val WORDS = mapOf(
            "executor" to "computer", "executors" to "computers", "kb" to "document", "mcp" to "app",
            "organization" to "organisation", "secret" to "key", "secrets" to "keys",
        )
    }
}

/** Everything the organisation's trail holds, narrowed, checked and carried away. */
@Composable
internal fun AdvancedAudit(session: AdminSession, version: Int) {
    if (!session.viewer.isOwnerOrAdmin) {
        NessieEmptyState(session.adminText("common.adminAccessRequired"))
        return
    }
    val words = remember(session) { AdvancedAuditWords(session) }
    var filters by remember { mutableStateOf(AdvancedAuditFilters.of(session.query)) }
    var actors by remember { mutableStateOf(AdvancedActors()) }
    LaunchedEffect(version) { actors = AdvancedActors.read(session) }
    AuditControls(session, words, actors, filters) { filters = it }
    AuditChecks(session, filters)
    AdvancedServerPages(
        session, TRAIL, filters.query, version, session.adminText("operations.audit.loadFailed"),
    ) { rows ->
        if (rows.isEmpty()) NessieEmptyState(
            if (filters.narrowed) session.adminText("operations.audit.nothingMatches")
            else session.adminText("operations.audit.nothingRecorded"),
        ) else NessieSection(title = session.adminText("operations.audit.events")) {
            rows.forEach { entry -> key(entry.id) { AuditRow(session, words, actors, entry) } }
        }
    }
}

@Composable
private fun AuditRow(
    session: AdminSession, words: AdvancedAuditWords, actors: AdvancedActors, entry: JSONObject,
) {
    val copy = rememberAdvancedCopy(session)
    val (outcome, tone) = words.outcome(entry.text("outcome"))
    val resource = entry.text("resourceId").let { if (it.isEmpty()) "" else ":" + it.take(8) }
    NessieListRow(
        words.action(entry.text("action")), subtitleLines = 3,
        subtitle = actors.name(entry.text("actorType"), entry.text("actorId")) + " → " +
            entry.text("resourceType") + resource + "\n" + copy.dateTime(entry.text("createdAt")),
        accessory = NessieRowAccessory.Pill(outcome, tone),
        onClick = { session.open("/admin/security/audit/" + segment(entry.id)) },
    )
}

@Composable
private fun AuditChecks(session: AdminSession, filters: AdvancedAuditFilters) {
    val context = LocalContext.current
    val actions = rememberAdvancedActions(session)
    var result by remember { mutableStateOf<JSONObject?>(null) }
    AdvancedButton(
        if (actions.busy == "verify") session.adminText("operations.audit.verifying")
        else session.adminText("operations.audit.verifyIntegrity"),
        icon = NessieIconName.ShieldCheck, loading = actions.busy == "verify",
    ) {
        result = null
        actions.run("verify", session.adminText("operations.audit.integrityError"), exactly = true) {
            result = session.get("$TRAIL/verify")
        }
    }
    AdvancedButton(
        if (actions.busy == "export") session.adminText("operations.audit.exporting")
        else session.adminText("operations.audit.export"),
        icon = NessieIconName.Download, loading = actions.busy == "export",
    ) {
        actions.run("export", session.adminText("operations.audit.exportError"), exactly = true) {
            val name = "audit-log-" + calendarDay(Date()) + ".csv"
            val held = session.page.download(advancedPath("$TRAIL/export", *filters.query.toTypedArray()), name)
            val file = withContext(Dispatchers.IO) {
                val received = pageCacheFile(held, context.cacheDir)
                tableShareFile(context.cacheDir, name).also {
                    received.copyTo(it, overwrite = true)
                    received.delete()
                }
            }
            if (session.page.active()) context.shareTableFile(file, "text/csv")
        }
    }
    AdvancedOutcome(actions)
    result?.let { AuditResult(session, it) }
}

/** Who, what, whether it worked, where and when: every choice is something the trail really holds. */
@Composable
private fun AuditControls(
    session: AdminSession, words: AdvancedAuditWords, actors: AdvancedActors, filters: AdvancedAuditFilters,
    onChange: (AdvancedAuditFilters) -> Unit,
) {
    var people by remember { mutableStateOf(listOf<String>()) }
    var codes by remember { mutableStateOf(listOf<String>()) }
    var places by remember { mutableStateOf(listOf<NessieOption<String>>()) }
    LaunchedEffect(Unit) {
        suspend fun known(group: String) = advancedQuietly { session.get("$TRAIL/summary?groupBy=$group") }
            .rows("entries").map { it.text("key") }
        suspend fun named(path: String, kind: String, group: String) =
            advancedQuietly { session.envelope(path) }.rows("data")
                .map { NessieOption(kind + it.id, group + " · " + it.text("name")) }
        people = known("actorId").take(100)
        codes = known("action")
        // The trail is the selected team's, so it is the only team an entry can be in.
        val own = named("/api/v1/identity/teams", "team:", session.adminText("operations.audit.team"))
            .filter { it.value == "team:" + session.viewer.teamId }
        places = own +
            named("/api/v1/tasks/projects", "project:", session.adminText("operations.audit.projects"))
    }
    fun held(known: List<String>, chosen: String) =
        if (chosen.isEmpty() || chosen in known) known else listOf(chosen) + known
    NessieChipStrip {
        listOf("all", "success", "denied", "error").forEach { outcome ->
            key(outcome) {
                NessieChip(
                    if (outcome == "all") session.adminText("operations.audit.all") else words.outcome(outcome).first,
                    isSelected = filters.outcome == outcome, onClick = { onChange(filters.copy(outcome = outcome)) },
                )
            }
        }
    }
    AdvancedChoice(
        session.adminText("operations.audit.who"), filters.actor, { onChange(filters.copy(actor = it)) },
        listOf(NessieOption("", session.adminText("operations.audit.anyone"))) +
            held(people, filters.actor).map { NessieOption(it, actors.name("service", it)) },
    )
    AdvancedChoice(
        session.adminText("operations.audit.what"), filters.action, { onChange(filters.copy(action = it)) },
        listOf(NessieOption("", session.adminText("operations.audit.anyAction"))) +
            held(codes, filters.action).map { NessieOption(it, words.action(it)) }.sortedBy { it.title },
    )
    AdvancedChoice(
        session.adminText("operations.audit.where"), filters.place, { onChange(filters.copy(place = it)) },
        listOf(NessieOption("", session.adminText("operations.audit.anywhere"))) + places,
    )
    // The first day never passes the last one.
    AuditDay(session, session.adminText("operations.audit.from"), filters.from) { day ->
        onChange(filters.copy(from = if (day != null && filters.to != null) minOf(day, filters.to) else day))
    }
    AuditDay(session, session.adminText("operations.audit.to"), filters.to) { day ->
        onChange(filters.copy(to = if (day != null && filters.from != null) maxOf(day, filters.from) else day))
    }
    if (filters.narrowed) AdvancedButton(
        session.adminText("operations.audit.clearFilters"), variant = NessieButtonVariant.Plain,
    ) { onChange(AdvancedAuditFilters()) }
}

@Composable
private fun AuditDay(session: AdminSession, label: String, day: Date?, onChange: (Date?) -> Unit) {
    NessieSection {
        NessieSwitchRow(label, day != null, { onChange(if (it) Date() else null) })
        if (day != null) LocalDateTimeRow(session.page.copy, label, day, { onChange(it) })
    }
}

/** The answer of a check, in a sentence. Entries older than the check are counted and said, never folded in. */
@Composable
private fun AuditResult(session: AdminSession, result: JSONObject) {
    val copy = rememberAdvancedCopy(session)
    val checked = result.advancedCount("checkedCount")
    val older = result.advancedCount("unchainedCount")
    val valid = result.optBoolean("valid")
    val broken = result.obj("firstBreak")
    fun entries(count: Int) = copy.adminCount(
        "operations.audit.verification.entries", count, "formattedCount" to copy.number(count),
    )
    val sentence = when {
        valid && checked > 0 -> copy.adminCount(
            "operations.audit.verification.verified", checked, "entries" to entries(checked),
        )
        valid && older > 0 ->
            session.adminText("operations.audit.verification.noneCheckable", "entries" to entries(older))
        valid -> session.adminText("operations.audit.verification.noneToVerify")
        // A break with no id is in an entry this team cannot open, so it is never called "this one".
        broken.text("reason").isNotEmpty() && broken.text("id").isEmpty() ->
            session.adminText("operations.audit.verification.otherTeam")
        broken.text("reason") in listOf("broken_link", "entry_hash_mismatch", "unexpected_prev_hash") ->
            session.adminText("operations.audit.verification.breaks." + broken.text("reason"))
        else -> session.adminText("operations.audit.verification.trailMismatch")
    }
    val intact = when {
        valid -> null
        checked > 0 -> copy.adminCount(
            "operations.audit.verification.intact", checked, "entries" to entries(checked),
        )
        else -> session.adminText("operations.audit.verification.noneIntact")
    }
    val unchecked = if (older > 0 && !(valid && checked == 0)) {
        session.adminText("operations.audit.verification.olderNote", "entries" to entries(older))
    } else null
    AdvancedNotice(
        listOfNotNull(sentence, intact, unchecked).joinToString("\n"),
        tone = if (!valid) NessieTone.Danger else if (checked == 0) NessieTone.Info else NessieTone.Success,
    )
    if (!valid && broken.id.isNotEmpty()) AdvancedButton(session.adminText("operations.audit.openEntry")) {
        session.open("/admin/security/audit/" + segment(broken.id))
    }
}
