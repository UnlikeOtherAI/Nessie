package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val CASES = "/api/v1/identity/safeguarding/cases"
private const val CASES_PAGE = "/admin/advanced/safeguarding"
private val DECISIONS = listOf("tell_unaccused_supervisor", "referred_to_authorities", "closed_no_action")
private val AGE_BANDS = listOf("under-6", "6-7", "8-9", "10-12", "13-15", "16-17")

/** The words of a safeguarding case. A case names the team and the age band, never the member. */
private class AdvancedCaseCopy(private val session: AdminSession) {
    fun age(item: JSONObject): String {
        val band = item.text("ageBand")
        return if (band in AGE_BANDS) session.adminText("safeguarding.ageBand." + band)
            else session.adminText("safeguarding.ageBand.unknown")
    }

    fun team(item: JSONObject): String =
        item.text("teamName").ifEmpty { session.adminText("safeguarding.case.teamUnknown") }

    fun title(item: JSONObject): String = team(item) + " · " + age(item)

    fun decision(item: JSONObject): String {
        val made = item.text("decision")
        return session.adminText("safeguarding.decision." + if (made in DECISIONS) made else "closed_no_action")
    }

    fun happened(event: JSONObject): String {
        val who = when {
            event.text("actorUserId").isEmpty() -> session.adminText("safeguarding.history.platform")
            event.optBoolean("actorIsYou") -> session.adminText("safeguarding.history.you")
            else -> session.adminText("safeguarding.history.anotherReviewer")
        }
        return session.adminText("safeguarding.history." + event.text("action"), "who" to who)
    }

    fun speaker(speaker: JSONObject): String = when (speaker.text("kind")) {
        "agent" -> speaker.text("name").ifEmpty { session.adminText("safeguarding.conversation.agent") }
        "member" -> session.adminText("safeguarding.conversation.member")
        else -> session.adminText("safeguarding.conversation.otherPerson")
    }
}

private fun reviews(session: AdminSession): Boolean =
    session.viewer.superAdmin && session.viewer.safeguardingReviewer

/** The cases waiting for a reviewer and the ones already decided. Only safeguarding reviewers read them. */
@Composable
internal fun AdvancedSafeguardingScreen(session: AdminSession) {
    var version by remember { mutableIntStateOf(0) }
    AdminScreen(session.page, session.adminText("safeguarding.title"), onRefresh = { version++ }) {
        if (reviews(session)) CaseQueue(session, version)
        else NessieEmptyState(session.adminText("safeguarding.refused"))
    }
}

@Composable
private fun CaseQueue(session: AdminSession, version: Int) {
    val copy = rememberAdvancedCopy(session)
    var status by remember { mutableStateOf("open") }
    var waiting by remember { mutableIntStateOf(0) }
    LaunchedEffect(version) {
        val open = advancedQuietly { session.get("$CASES?status=open") }
        if (open.has("items")) waiting = open.rows("items").size
    }
    NessieTabStrip(
        status, { status = it },
        listOf(
            NessieTab("open", session.adminText("safeguarding.open"), waiting),
            NessieTab("decided", session.adminText("safeguarding.decided")),
        ),
    )
    AdvancedNotice(session.adminText("safeguarding.intro"))
    AdvancedRead(
        session, status, session.adminText("safeguarding.loadFailed"), version = version,
        load = { session.get("$CASES?status=$status") },
    ) { found ->
        val rows = found.rows("items")
        val unchecked = found.advancedCount("uncheckedRuns")
        if (status == "open" && unchecked > 0)
            AdvancedNotice(copy.adminCount("safeguarding.unchecked", unchecked), tone = NessieTone.Warning)
        if (rows.isEmpty()) NessieEmptyState(
            if (status == "open") session.adminText("safeguarding.emptyOpen")
            else session.adminText("safeguarding.emptyDecided"),
        ) else AdvancedPages(session, rows, { it.id }) { item -> CaseRow(session, copy, item) }
    }
}

@Composable
private fun CaseRow(session: AdminSession, copy: AdvancedCopy, item: JSONObject) {
    val words = remember(session) { AdvancedCaseCopy(session) }
    val opened = session.adminText("safeguarding.row.opened", "when" to copy.dateTime(item.text("openedAt")))
    val decided = if (item.text("decision").isEmpty()) "" else words.decision(item)
    NessieListRow(
        words.title(item), subtitleLines = 5,
        subtitle = listOf(decided, opened, item.text("reason")).filter { it.isNotEmpty() }.joinToString(" · "),
        accessory = if (item.text("status") == "open") NessieRowAccessory.Pill(
            session.adminText("safeguarding.row.waiting"), NessieTone.Warning,
        ) else NessieRowAccessory.Pill(session.adminText("safeguarding.decided"), NessieTone.Neutral),
        onClick = { session.open(CASES_PAGE + "/" + segment(item.id)) },
    )
}

/** One case. The conversation is asked for only once the case itself has been allowed. */
@Composable
internal fun AdvancedSafeguardingCase(session: AdminSession, id: String) {
    val words = remember(session) { AdvancedCaseCopy(session) }
    var version by remember { mutableIntStateOf(0) }
    // The case as the decision left it, so it is not read, and noted as read, again.
    var decided by remember(id) { mutableStateOf<JSONObject?>(null) }
    val reviewer = reviews(session)
    SecretOnScreen(reviewer)
    AdminScreen(
        session.page, decided?.let { words.title(it) } ?: session.adminText("safeguarding.case.title"),
        onRefresh = {
            decided = null
            version++
        },
    ) {
        if (!reviewer) NessieEmptyState(session.adminText("safeguarding.refused"))
        else AdvancedRead(
            session, id, session.adminText("safeguarding.case.loadFailed"), version = version,
            load = { session.get(CASES + "/" + segment(id)) },
        ) { found -> CaseReview(session, words, id, decided ?: found) { decided = it } }
    }
}

@Composable
private fun CaseReview(
    session: AdminSession, words: AdvancedCaseCopy, id: String, item: JSONObject, recorded: (JSONObject) -> Unit,
) {
    val copy = rememberAdvancedCopy(session)
    val open = item.text("status") == "open"
    val again = item.advancedCount("laterJudgements")
    NessieSection {
        NessieListRow(
            if (open) session.adminText("safeguarding.row.waiting") else words.decision(item), titleLines = 4,
            subtitle = if (again > 0) copy.adminCount("safeguarding.case.laterJudgements", again) else null,
        )
        NessieValueRow(session.adminText("safeguarding.case.team"), words.team(item))
        NessieValueRow(session.adminText("safeguarding.case.ageBand"), words.age(item))
        NessieValueRow(session.adminText("safeguarding.case.opened"), copy.dateTime(item.text("openedAt")))
        NessieValueRow(
            session.adminText("safeguarding.case.conversationState"),
            if (item.optBoolean("withheld")) session.adminText("safeguarding.case.withheld")
            else session.adminText("safeguarding.case.released"),
        )
    }
    NessieSectionHeader(session.adminText("safeguarding.case.reasonLabel"))
    AdvancedText(item.text("reason"), NessieTextRole.Body, NessieColorRole.Ink)
    NessieSectionHeader(session.adminText("safeguarding.conversation.title"))
    CaseConversation(session, words, id)
    NessieSectionHeader(session.adminText("safeguarding.decide.title"))
    if (open) CaseDecision(session, id, recorded)
    else NessieSection {
        NessieListRow(
            words.decision(item), subtitle = item.text("decisionNote").ifEmpty { null }, titleLines = 4,
            subtitleLines = 200, meta = copy.dateTime(item.text("decidedAt")).ifEmpty { null },
        )
    }
    NessieSectionHeader(session.adminText("safeguarding.history.title"))
    val events = item.rows("events")
    events.forEachIndexed { index, event ->
        key(index) {
            NessiePageMargin {
                val note = event.text("note")
                NessieTimelineItem(
                    words.happened(event), meta = copy.dateTime(event.text("createdAt")),
                    isLast = index == events.lastIndex,
                ) {
                    if (note.isNotEmpty())
                        NessieText(note, role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
                }
            }
        }
    }
}

/** What was said, word for word. Speakers are roles, not people, and nothing here can be copied. */
@Composable
private fun CaseConversation(session: AdminSession, words: AdvancedCaseCopy, id: String) {
    val copy = rememberAdvancedCopy(session)
    AdvancedRead(
        session, id, session.adminText("safeguarding.loadFailed"),
        load = { session.get(CASES + "/" + segment(id) + "/conversation") },
    ) { found ->
        val messages = found.rows("items").withIndex().toList()
        if (found.optBoolean("truncated")) AdvancedNotice(session.adminText("safeguarding.conversation.truncated"))
        if (messages.isEmpty()) NessieEmptyState(session.adminText("safeguarding.conversation.empty"))
        else AdvancedPages(session, messages, { it.index.toString() }) { (_, message) ->
            val removed = if (!message.optBoolean("deleted")) ""
                else session.adminText("safeguarding.conversation.removed")
            NessieListRow(
                words.speaker(message.obj("speaker")), subtitle = message.text("content"), subtitleLines = 2_000,
                meta = listOf(copy.dateTime(message.text("createdAt")), removed).filter { it.isNotEmpty() }
                    .joinToString(" · "),
            )
        }
    }
}

/** Records what a reviewer did. It is kept with their name and cannot be changed afterwards. */
@Composable
private fun CaseDecision(session: AdminSession, id: String, recorded: (JSONObject) -> Unit) {
    val actions = rememberAdvancedActions(session)
    var decision by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    var conversation by remember { mutableStateOf("keep_withheld") }
    var tried by remember { mutableStateOf(false) }
    val enabled = actions.busy == null
    AdvancedNotice(session.adminText("safeguarding.decide.intro"))
    AdvancedChoice(
        session.adminText("safeguarding.decide.decisionLabel"), decision, { decision = it },
        listOf(NessieOption("", session.adminText("safeguarding.decide.chooseDecision"))) +
            DECISIONS.map { NessieOption(it, session.adminText("safeguarding.decision." + it)) },
        required = true, enabled = enabled,
    )
    if (decision.isNotEmpty()) AdvancedText(session.adminText("safeguarding.decisionHelp." + decision))
    else if (tried)
        AdvancedNotice(session.adminText("safeguarding.decide.chooseDecision"), tone = NessieTone.Warning)
    AdvancedLongInput(
        session.adminText("safeguarding.decide.noteLabel"), note, { note = it.take(4_000) }, required = true,
        help = session.adminText("safeguarding.decide.noteHelp"), lines = 4, enabled = enabled,
        error = if (tried && note.isBlank()) session.adminText("safeguarding.decide.noteRequired") else null,
    )
    AdvancedChoice(
        session.adminText("safeguarding.decide.conversationLabel"), conversation, { conversation = it },
        listOf(
            NessieOption("keep_withheld", session.adminText("safeguarding.decide.keepWithheld")),
            NessieOption("release", session.adminText("safeguarding.decide.release")),
        ),
        enabled = enabled,
    )
    if (conversation == "release")
        AdvancedNotice(session.adminText("safeguarding.decide.releaseHelp"), tone = NessieTone.Warning)
    else AdvancedText(session.adminText("safeguarding.decide.keepWithheldHelp"))
    AdvancedOutcome(actions)
    AdvancedButton(
        session.adminText("safeguarding.decide.submit"), variant = NessieButtonVariant.Primary, loading = !enabled,
    ) {
        tried = true
        if (decision.isNotEmpty() && note.isNotBlank()) {
            val body = JSONObject().put("decision", decision).put("note", note.trim())
                .put("conversation", conversation)
            actions.run("decide", session.adminText("safeguarding.decide.failed"), exactly = true) {
                recorded(session.post(CASES + "/" + segment(id) + "/decision", body))
            }
        }
    }
}
