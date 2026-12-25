package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private enum class AdminAgentPublishQuestion { Change, Discard }

/** The version being published as the server last told it. */
private class AdminAgentVersionRead {
    var version by mutableStateOf<JSONObject?>(null)
    var problem by mutableStateOf<String?>(null)

    /** The version is gone, so there is nothing left to read. */
    var over = false
}

/** What a review can do with its version. */
private class AdminAgentVersionWork(
    val session: AdminSession, val path: String, val actions: AdminAgentActions, val read: AdminAgentVersionRead,
    val settled: () -> Unit,
) {
    private fun act(id: String, fallback: String, work: suspend () -> Unit) {
        actions.run(id, fallback) {
            adminAgentStore(session, fallback, work)
            actions.refresh()
        }
    }

    fun openListing(slug: String) = session.open("/admin/agent-store/" + segment(slug) + "?tab=manage")

    fun takeBack() = act("take-back", session.adminText("agentStore.publish.takeBackError")) {
        session.post("$path/take-back")
        settled()
    }

    fun prepare() = act("prepare", session.adminText("agentStore.publish.prepareError")) {
        session.post("$path/prepare")
    }

    fun offer(audience: String) = act("audience", session.adminText("agentStore.publish.saveError")) {
        session.patch(path, agentBody("audience" to audience))
    }

    fun publish() = act("publish", session.adminText("agentStore.publish.publishError")) {
        val result = session.post("$path/publish")
        settled()
        if (result.text("status") == "published") openListing(result.text("slug"))
    }

    fun discard(leaving: Boolean) = act("discard", session.adminText("agentStore.publish.discardError")) {
        session.delete(path)
        read.over = true
        if (leaving) session.back() else settled()
    }
}

/** The second step: everything that will be published, what still needs a person, and the press that publishes it. */
@Composable
internal fun AdminAgentPublishReview(
    session: AdminSession, agentId: String, versionId: String,
    /** Rises when the reader pulls to refresh. */
    refresh: Int,
    onName: (String) -> Unit,
    /** The version is over: published, taken back or thrown away. */
    settled: () -> Unit,
) {
    val path = "/api/v1/agents/agent-store/versions/" + segment(versionId)
    val actions = rememberAdminAgentActions(session)
    val read = remember(path) { AdminAgentVersionRead() }
    val finish by rememberUpdatedState(settled)
    val named by rememberUpdatedState(onName)
    val work = remember(session, path, actions, read) {
        AdminAgentVersionWork(session, path, actions, read) { finish() }
    }
    var attempt by remember { mutableIntStateOf(0) }
    var question by remember { mutableStateOf<AdminAgentPublishQuestion?>(null) }
    var selected by remember { mutableStateOf(session.query["item"]?.ifEmpty { null }) }
    val presented = LocalPagePresented.current
    LaunchedEffect(path, attempt, refresh, actions.version, presented) {
        if (presented) follow(session, path, read) { named(it) }
    }

    val version = read.version
    val problem = read.problem
    when {
        version != null && version.text("agentId") != agentId ->
            NessieEmptyState(session.adminText("agentStore.publish.loadError"), icon = NessieIconName.AgentStore)
        version != null && version.text("status") == "in_review" -> Waiting(work, version)
        version != null -> Review(work, version, open = { selected = it }) { question = it }
        problem != null ->
            NessieErrorState(problem, layout = NessieStateLayout.Inline, onRetry = { attempt++ })
        else -> NessieSkeleton(count = 5)
    }

    val item = version?.rows("items")?.firstOrNull { it.id == selected }
    NessieSheet(
        if (item == null) session.adminText("agentStore.publish.itemsLabel")
        else AdminAgentPublishItem.title(session, item),
        selected != null, { selected = null }, size = NessieSheetSize.Large,
    ) {
        if (version == null || item == null) {
            NessieEmptyState(session.adminText("agentStore.publish.itemLoadError"), icon = NessieIconName.FileText)
        } else key(item.id) {
            AdminAgentPublishReader(session, path, version, item) { actions.refresh() }
        }
    }
    val leaving = question == AdminAgentPublishQuestion.Discard
    NessieConfirm(
        question != null,
        title = if (leaving) session.adminText("agentStore.publish.discardTitle")
        else session.adminText("agentStore.publish.changeSharedTitle"),
        confirmTitle = if (leaving) session.adminText("agentStore.publish.discardConfirm")
        else session.adminText("agentStore.publish.changeSharedConfirm"),
        cancelTitle = session.adminText("common.cancel"),
        onConfirm = { work.discard(leaving) }, onDismiss = { question = null },
        message = if (leaving) session.adminText("agentStore.publish.discardBody")
        else session.adminText("agentStore.publish.changeSharedBody"),
    )
}

/** Reads the version, and reads it again for as long as it is being prepared or checked. */
private suspend fun follow(
    session: AdminSession, path: String, read: AdminAgentVersionRead, onName: (String) -> Unit,
) {
    while (!read.over) {
        try {
            val next = session.get(path)
            read.version = next
            read.problem = null
            onName(next.text("agentName"))
        } catch (gone: CancellationException) {
            throw gone
        } catch (error: Exception) {
            if (read.over) return
            read.problem = AdminAgentStoreWords.refusal(
                session, error, session.adminText("agentStore.publish.loadError"),
            )
            if (error.agentStatus == 404) read.version = null
        }
        val version = read.version ?: return
        val busy = version.text("status") == "preparing" ||
            version.rows("items").any { AdminAgentPublishItem.busy(it) }
        if (!busy) return
        delay(2_000)
    }
}

/** Sent to Nessie: nothing can change until somebody there has read it. */
@Composable
private fun Waiting(work: AdminAgentVersionWork, version: JSONObject) {
    val session = work.session
    AdminAgentNote(
        session.adminText(
            "agentStore.publish.waitingBody", "date" to session.agentWords.day(version.text("submittedAt")),
        ),
        title = session.adminText("agentStore.publish.waitingTitle"),
    )
    AdminAgentButton(
        session.adminText("agentStore.publish.openListing"), icon = NessieIconName.AgentStore,
        variant = NessieButtonVariant.Primary,
    ) { work.openListing(version.text("slug")) }
    AdminAgentButton(
        session.adminText("agentStore.publish.takeBack"), icon = NessieIconName.Undo,
        busy = work.actions.busy != null,
    ) { work.takeBack() }
    AdminAgentProblem(work.actions)
}

@Composable
private fun Review(
    work: AdminAgentVersionWork, version: JSONObject, open: (String) -> Unit,
    ask: (AdminAgentPublishQuestion) -> Unit,
) {
    val session = work.session
    val busy = work.actions.busy
    val status = version.text("status")
    val editable = AdminAgentPublishItem.editable(version)
    AdminAgentLine(session.adminText("agentStore.publish.step2"))
    when (status) {
        "preparing" -> {
            val progress = version.obj("progress")
            NessieSpinner(
                label = session.adminText(
                    "agentStore.publish.stripPreparing",
                    "done" to session.agentWords.number(progress.agentWhole("done")),
                    "total" to session.agentWords.number(progress.agentWhole("total")),
                ),
            )
        }
        "failed" -> AdminAgentNote(
            failure(session, version.text("failure")), title = session.adminText("agentStore.publish.stripFailed"),
            tone = NessieTone.Danger,
        ) {
            NessieButton(
                session.adminText("agentStore.publish.prepareAgain"), { work.prepare() },
                size = NessieButtonSize.Compact, isLoading = busy != null, enabled = busy == null,
            )
        }
        else -> Summary(work, version, editable)
    }
    if (status != "failed") Items(session, version, open)
    AdminAgentProblem(work.actions)
    if (editable || status == "preparing") {
        val audience = version.text("audience")
        AdminAgentButton(
            if (busy == "publish") session.adminText("agentStore.publish.publishing")
            else publishLabel(session, audience),
            variant = NessieButtonVariant.Primary, busy = busy == "publish",
            enabled = busy == null && editable && version.obj("gate").optBoolean("ready") &&
                audience in version.agentTexts("audiences"),
        ) { work.publish() }
    }
    if (editable || status == "failed") {
        AdminAgentButton(session.adminText("agentStore.publish.changeShared"), enabled = busy == null) {
            ask(AdminAgentPublishQuestion.Change)
        }
    }
    AdminAgentButton(
        session.adminText("agentStore.publish.discard"), icon = NessieIconName.Trash, destructive = true,
        enabled = busy == null,
    ) { ask(AdminAgentPublishQuestion.Discard) }
}

@Composable
private fun Summary(work: AdminAgentVersionWork, version: JSONObject, editable: Boolean) {
    val session = work.session
    val words = session.agentWords
    val gate = version.obj("gate")
    val ready = gate.optBoolean("ready")
    val included = version.rows("items").count { it.optBoolean("included") }
    val removed = AdminAgentPublishItem.removed(version)
    val audience = version.text("audience")
    AdminAgentNote(
        agentJoined(
            words.adminCount("agentStore.publish.stripItems", included),
            if (removed > 0) words.adminCount("agentStore.publish.stripRemoved", removed) else null,
            if (ready) readyWords(session, audience) else todo(words, gate),
        ),
        tone = if (ready) NessieTone.Success else NessieTone.Warning,
    )
    val blockers = gate.agentTexts("blockers").map { blocker(session, it, gate) }
    if (!ready && blockers.isNotEmpty()) {
        AdminAgentLine(session.adminText("agentStore.publish.gateFirst", "list" to words.list(blockers)))
    }
    val note = version.text("reviewNote")
    if (note.isNotEmpty()) {
        AdminAgentNote(note, title = session.adminText("agentStore.publish.reviewNote"), tone = NessieTone.Warning)
    }
    val audiences = version.agentTexts("audiences")
    val heading = session.adminText("agentStore.publish.audienceHeading")
    if (editable && audiences.size > 1) {
        AdminAgentField(heading) {
            NessieSelect(
                heading, audience, { if (it != audience) work.offer(it) },
                options = audiences.map { NessieOption(it, AdminAgentStoreWords.audience(session, it)) },
                enabled = work.actions.busy == null,
            )
        }
    } else {
        NessieSection { NessieValueRow(heading, AdminAgentStoreWords.audience(session, audience)) }
    }
}

@Composable
private fun Items(session: AdminSession, version: JSONObject, open: (String) -> Unit) {
    for (group in AdminAgentPublishItem.Group.entries) key(group) {
        val rows = AdminAgentPublishItem.ordered(version.rows("items").filter { it.text("kind") in group.kinds })
        if (rows.isNotEmpty()) {
            NessieSection(title = group.title(session)) {
                for (item in rows) key(item.id) {
                    val mark = AdminAgentPublishItem.mark(item)
                    NessieListRow(
                        AdminAgentPublishItem.title(session, item), subtitle = mark.label(session),
                        leading = NessieRowLeading.Icon(mark.icon, mark.tone),
                        accessory = NessieRowAccessory.Chevron, onClick = { open(item.id) },
                    )
                }
            }
        }
    }
}

private fun todo(words: AdminAgentWords, gate: JSONObject): String {
    val fix = gate.agentWhole("toFix")
    val decide = gate.agentWhole("toDecide")
    val unchecked = gate.agentWhole("unchecked")
    return agentJoined(
        if (fix > 0) words.adminCount("agentStore.publish.stripToFix", fix) else null,
        if (decide > 0) words.adminCount("agentStore.publish.stripToDecide", decide) else null,
        if (unchecked > 0) words.adminCount("agentStore.publish.stripUnchecked", unchecked) else null,
    )
}

private fun blocker(session: AdminSession, name: String, gate: JSONObject): String = when (name) {
    "audience_not_allowed" -> session.adminText("agentStore.publish.gateAudience")
    "findings_to_decide" ->
        session.agentWords.adminCount("agentStore.publish.gateToDecide", gate.agentWhole("toDecide"))
    "findings_to_fix" -> session.agentWords.adminCount("agentStore.publish.gateToFix", gate.agentWhole("toFix"))
    "listing_incomplete" -> session.adminText("agentStore.publish.gateListing")
    "still_preparing" -> session.adminText("agentStore.publish.gateStillPreparing")
    else -> session.adminText("agentStore.publish.gateUnchecked")
}

private fun readyWords(session: AdminSession, audience: String): String = when (audience) {
    "global" -> session.adminText("agentStore.publish.stripReadyGlobal")
    "organization" -> session.adminText("agentStore.publish.stripReadyOrganization")
    else -> session.adminText("agentStore.publish.stripReadyTeam")
}

private fun publishLabel(session: AdminSession, audience: String): String = when (audience) {
    "global" -> session.adminText("agentStore.publish.publishGlobal")
    "organization" -> session.adminText("agentStore.publish.publishOrganization")
    else -> session.adminText("agentStore.publish.publishTeam")
}

private fun failure(session: AdminSession, reason: String): String = when (reason) {
    "agent_gone" -> session.adminText("agentStore.publish.failureAgentGone")
    "model_unavailable" -> session.adminText("agentStore.publish.failureModel")
    "over_limit" -> session.adminText("agentStore.publish.failureLimit")
    "source_unreadable" -> session.adminText("agentStore.publish.failureSource")
    else -> session.adminText("agentStore.publish.failureInternal")
}
