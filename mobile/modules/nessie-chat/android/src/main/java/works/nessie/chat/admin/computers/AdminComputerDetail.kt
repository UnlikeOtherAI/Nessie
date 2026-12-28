package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Everything a computer's page reads before it draws a tab. */
internal data class AdminComputerData(
    val record: JSONObject,
    val access: JSONObject,
    val sharing: JSONObject?,
    val sync: JSONObject?,
    val running: Int,
    val hosts: List<JSONObject>,
) {
    val id get() = record.id
    val name get() = record.text("label")
    val canManage get() = access.optBoolean("canManage")
    val privateScope get() = record.obj("scope").text("kind") == "private"

    val syncVisible: Boolean get() {
        val status = sync?.text("status") ?: return false
        return status != "not_private" && (canManage || status != "not_requested")
    }

    val latestActive: JSONObject? get() = access.rows("descriptorRevisions")
        .filter { it.text("reviewStatus") == "active" }
        .maxByOrNull { it.optInt("revision") }

    val presence: String get() = when (record.text("status")) {
        "online", "draining" -> "online"
        "paused" -> "paused"
        else -> "offline"
    }

    val condition: String? get() = when (record.text("status")) {
        "draining" -> "finishing"
        "error" -> "error"
        "pending_pairing" -> "unfinished"
        "revoked" -> "disconnected"
        else -> null
    }
}

internal fun AdminSession.computerStatusLabel(data: AdminComputerData): String {
    val condition = data.condition ?: return computerPresenceLabel(data.presence)
    return adminText("computerPage.condition.${condition}.label")
}

internal fun AdminSession.computerStatusTitle(data: AdminComputerData): String {
    val condition = data.condition ?: return computerPresenceTitle(data.presence)
    return adminText("computerPage.condition.${condition}.title")
}

private data class AdminComputerPrepared(val changeId: String = "", val token: String = "")

/** One computer: its state, what may be done to it and its tabs. */
@Composable
internal fun AdminComputerDetail(session: AdminSession, id: String) {
    val actions = rememberActions()
    val query = session.query
    var data by remember { mutableStateOf<AdminComputerData?>(null) }
    var failure by remember { mutableStateOf("") }
    var reading by remember { mutableStateOf(false) }
    var tab by remember { mutableStateOf(query["tab"] ?: "overview") }
    var prepared by remember { mutableStateOf(AdminComputerPrepared()) }
    var execution by remember {
        mutableStateOf(query["executionKeys"] == "1" || query.containsKey("executionEnrollment"))
    }
    var retained by remember {
        mutableStateOf(
            query["retainedImport"] == "1" || query.containsKey("retainedEnrollment") ||
                query.containsKey("retainedGrant"),
        )
    }
    LaunchedEffect(actions.version) {
        reading = true
        try {
            data = session.readComputer(id)
            failure = ""
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            // The previous management controls depend on both the record and the access check.
            data = null
            val code = (error as? PageFailure)?.code
            if (code == "HTTP_403" || code == "HTTP_404") {
                failure = session.adminText("computerPage.missing")
            } else {
                failure = session.adminText("computerPage.loadFailed")
            }
        } finally {
            reading = false
        }
    }
    RefreshVisiblePage(session.page, reading || actions.busy != null, 20_000, actions::refresh)
    val current = data
    val title = current?.name ?: session.adminText("computerPage.fallbackTitle")
    AdminScreen(session.page, title, onRefresh = { actions.refresh() }) {
        if (failure.isNotEmpty()) {
            NessieErrorState(failure, layout = NessieStateLayout.Inline, onRetry = actions::refresh)
        }
        if (current != null) {
            AdminComputerHeader(session, current, actions) { action ->
                actions.submit(action, session.adminText("computerPage.errors.lifecycle")) {
                    val change = JSONObject().put("kind", "lifecycle").put("action", action)
                    val reply = session.post(
                        "/api/v1/executors/executor-access-changes",
                        JSONObject().put("executorId", id).put("change", change),
                    )
                    prepared = AdminComputerPrepared(reply.text("accessChangeId"), reply.text("confirmationToken"))
                }
            }
            NessieTabStrip(tab, { tab = it }, session.computerTabs(current))
            if (current.canManage && session.viewer.teamId.isNotEmpty() && current.sharing == null &&
                (tab == "people" || tab == "overview")
            ) {
                NessieErrorState(
                    session.adminText("computerPage.sharingLoadFailed"),
                    layout = NessieStateLayout.Inline, onRetry = actions::refresh,
                )
            }
            when {
                tab == "agents" -> AdminComputerAgents(session, current, actions)
                tab == "people" -> AdminComputerPeople(session, current, actions)
                tab == "sessions" -> AdminComputerSessionsTab(
                    session, current, actions, { execution = true }, { retained = true },
                )
                tab == "activity" -> AdminComputerActivity(session, current, actions)
                tab == "sync" && current.syncVisible -> AdminComputerSync(session, current, actions)
                else -> AdminComputerOverview(session, current, actions) { tab = it }
            }
        } else if (failure.isEmpty()) NessieSpinner(label = session.adminText("computerPage.loading"))
    }
    NessieSheet(
        session.adminText("executors.change.unknown.title"), prepared.changeId.isNotEmpty(),
        { prepared = AdminComputerPrepared() }, size = NessieSheetSize.Large,
    ) {
        AdminComputerChangeReview(session, prepared.changeId, prepared.token) { change ->
            prepared = AdminComputerPrepared()
            actions.refresh()
            if (change?.text("action") == "remove") session.open("/admin/computers")
        }
    }
    NessieSheet(
        session.adminText("executors.executionIssuer.doorway"), execution, { execution = false },
        size = NessieSheetSize.Large,
    ) { AdminComputerExecutionKeys(session, id, query["executionEnrollment"].orEmpty()) }
    NessieSheet(
        session.adminText("executors.retainedImport.title"), retained, { retained = false },
        size = NessieSheetSize.Large,
    ) {
        AdminComputerRetainedImport(
            session, id, query["retainedEnrollment"].orEmpty(), query["retainedGrant"].orEmpty(),
        )
    }
}

@Composable
private fun AdminComputerHeader(
    session: AdminSession,
    data: AdminComputerData,
    actions: PageActions,
    prepare: (String) -> Unit,
) {
    val os = data.record.obj("platformFacts").obj("platform").text("os")
    val detail = devDetails(
        session.computerOs(os),
        session.computerStatusLabel(data),
        if (data.presence == "online") "" else session.adminText(
            "computerPage.status.lastSeen", "ago" to session.computerAgo(data.record.text("lastSeenAt")),
        ),
    )
    val menu: (@Composable () -> Unit)? = if (!data.canManage) null else {
        { NessieMoreButton(listOf(session.computerLifecycle(data.record.text("status"), prepare))) }
    }
    NessiePageHeader(data.name, subtitle = detail, trailing = menu)
    if (data.record.optBoolean("ownerConfirmationNeeded")) {
        NessiePageMargin {
            NessieNotice(session.adminText("computerPage.ownerConfirmation.body"), tone = NessieTone.Warning)
        }
        AdminComputerButton(
            session.adminText("computerPage.ownerConfirmation.action"), busy = actions.busy == "confirm",
        ) {
            actions.computerWrite("confirm", session.adminText("computerPage.ownerConfirmation.failed")) {
                session.post(adminComputerPath(data.id, "/owner-confirmation"))
            }
        }
    }
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
}

private fun AdminSession.computerLifecycle(status: String, prepare: (String) -> Unit): List<NessieMenuItem> {
    val choices = mutableListOf<String>()
    if (status == "paused") choices += "resume"
    if (status in listOf("online", "offline", "error")) choices += "pause"
    if (status != "revoked" && status != "pending_pairing") choices += "revoke"
    choices += "remove"
    return choices.map { action ->
        NessieMenuItem(
            adminText("computerPage.lifecycle.${action}"),
            destructive = action == "remove" || action == "revoke",
        ) { prepare(action) }
    }
}

private fun AdminSession.computerTabs(data: AdminComputerData): List<NessieTab<String>> {
    val tabs = mutableListOf(
        NessieTab("overview", adminText("computerPage.tabs.overview")),
        NessieTab("agents", adminText("computerPage.tabs.agents")),
        NessieTab("people", adminText("computerPage.tabs.people")),
        NessieTab("sessions", adminText("computerPage.tabs.sessions")),
        NessieTab("activity", adminText("computerPage.tabs.activity")),
    )
    if (data.syncVisible) tabs += NessieTab("sync", adminText("computerPage.tabs.sync"))
    return tabs
}

private suspend fun AdminSession.readComputer(id: String): AdminComputerData {
    val record = get(adminComputerPath(id))
    val access = get(adminComputerPath(id, "/access"))
    val sharing = if (!access.optBoolean("canManage") || viewer.teamId.isEmpty()) null
    else adminComputerOptional { AdminComputerSharing.read(this, id) }
    val sync = if (record.obj("scope").text("kind") != "private") null
    else adminComputerOptional { get(adminComputerPath(id, "/folder-sync")) }
    val reported = adminComputerOptional {
        computerRows("/api/v1/executors/executor-sessions?executorId=" + adminQuery(id))
    }
    val inference = adminComputerOptional { get("/api/v1/inference/local/hosts") }
    return AdminComputerData(
        record = record,
        access = access,
        sharing = sharing,
        sync = sync,
        running = reported.orEmpty().count { it.text("status") in adminComputerOpenStatuses },
        hosts = inference?.rows("hosts").orEmpty().filter { it.text("executorId") == id },
    )
}
