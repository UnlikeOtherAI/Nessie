package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject
import works.nessie.ui.*

/** `/admin/computers/sessions`: every session the reader may open, and the way to bring older T3 history in. */
@Composable
internal fun AdminComputerSessionsPage(session: AdminSession) {
    val actions = rememberActions()
    var choosing by remember { mutableStateOf(false) }
    val source = session.query["source"] ?: "all"
    AdminScreen(session.page, session.adminText("executors.sessions.title"), onRefresh = { actions.refresh() }) {
        if (source == "all" || source == "t3") {
            NessieSection {
                NessieListRow(
                    session.adminText("executors.retainedImport.discover"),
                    accessory = NessieRowAccessory.Chevron, onClick = { choosing = true },
                )
            }
        }
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        DevCatalog(session.page, actions, null)
    }
    NessieSheet(
        session.adminText("executors.retainedImport.computer"), choosing, { choosing = false },
        size = NessieSheetSize.Large,
    ) {
        AdminComputerRetainedChooser(session) { id ->
            choosing = false
            session.open("/admin/computers/${segment(id)}?tab=sessions&source=t3&retainedImport=1")
        }
    }
}

/** The computers whose retained history could be imported. */
@Composable
private fun AdminComputerRetainedChooser(session: AdminSession, choose: (String) -> Unit) {
    var paging by remember { mutableStateOf(AdminComputerPaging()) }
    AdminComputerLoad(
        session, key = paging, failure = session.adminText("executors.retainedImport.unavailable"),
        load = { session.envelope(paging.path("/api/v1/executors?index=1")) },
    ) { envelope ->
        val computers = envelope.rows("data")
        val meta = envelope.obj("meta")
        if (computers.isEmpty()) NessieEmptyState(session.adminText("executors.retainedImport.noComputers"))
        NessieSection {
            computers.forEach { computer ->
                key(computer.id) {
                    NessieListRow(
                        computer.text("label"), accessory = NessieRowAccessory.Chevron,
                        onClick = { choose(computer.id) },
                    )
                }
            }
        }
        AdminPager(
            session, page = paging.page, pageCount = paging.pageCount(meta), total = meta.optInt("total"),
            pageSize = paging.limit, onPage = { paging = paging.turn(it, meta) },
        )
    }
}

/** The Sessions tab of one computer: who is using its apps, what is open on it and the session catalog. */
@Composable
internal fun AdminComputerSessionsTab(
    session: AdminSession,
    data: AdminComputerData,
    actions: PageActions,
    execution: () -> Unit,
    retained: () -> Unit,
) {
    val windows = data.record.obj("platformFacts").obj("platform").text("os") == "windows"
    NessieSection {
        if (windows) {
            NessieListRow(
                session.adminText("executors.executionIssuer.doorway"),
                accessory = NessieRowAccessory.Chevron, onClick = execution,
            )
        }
        NessieListRow(
            session.adminText("executors.retainedImport.discover"),
            accessory = NessieRowAccessory.Chevron, onClick = retained,
        )
        NessieListRow(
            session.adminText("settings.pairedAgents.t3Launch.title"),
            subtitle = session.adminText("settings.pairedAgents.t3Launch.doorway"),
            accessory = NessieRowAccessory.Chevron, subtitleLines = 6,
            onClick = { session.open("/settings/security?tab=programs") },
        )
    }
    if (data.canManage) {
        AdminComputerInUse(session, data.id, actions)
        if (data.access.codingSessionsUnchecked()) {
            NessieSection { NessieListRow(session.adminText("computerPage.sessions.unchecked"), titleLines = 6) }
        } else if (data.access.text("executorId") == data.id) {
            AdminComputerOpenSessions(session, data.id, data.name, actions)
        }
    }
    DevCatalog(session.page, actions, data.id)
}

/** Agents that hold this computer's apps for one conversation, each of which may be ended. */
@Composable
private fun AdminComputerInUse(session: AdminSession, computerId: String, actions: PageActions) {
    AdminComputerLoad(
        session, key = actions.version, every = 20_000,
        load = {
            val leases = session.computerRows(adminComputerPath(computerId, "/leases"))
            val users = adminComputerOptional { session.computerRows("/api/v1/identity/users") }.orEmpty()
            leases to users
        },
    ) { (leases, users) ->
        NessieSection {
            NessieListRow(
                session.adminText("computerPage.inUse.title"),
                subtitle = session.adminText("computerPage.inUse.description"), subtitleLines = 8,
            )
            if (leases.isEmpty()) NessieListRow(session.adminText("computerPage.inUse.none"), titleLines = 4)
        }
        leases.forEach { lease -> key(lease.id) { AdminComputerLease(session, lease, users, actions) } }
    }
}

@Composable
private fun AdminComputerLease(
    session: AdminSession,
    lease: JSONObject,
    users: List<JSONObject>,
    actions: PageActions,
) {
    val holder = lease.text("holderUserId")
    val person = users.firstOrNull { it.id == holder }?.text("displayName").orEmpty()
        .ifEmpty { session.unknownUser() }
    val agent = lease.obj("agent").text("name")
    val conversation = lease.optJSONObject("conversation")
    val detail = session.adminText(
        "computerPage.inUse.detail", "person" to person, "until" to session.computerDate(lease.text("expiresAt")),
    )
    val where = conversation?.text("label") ?: session.adminText("computerPage.inUse.conversationHidden")
    NessieSection {
        NessieListRow(
            agent.ifEmpty { session.adminText("computerPage.inUse.agentHidden") },
            subtitle = "$detail\n$where", subtitleLines = 6,
            onClick = conversation?.let { { session.open("/channels/${segment(it.text("channelId"))}") } },
        )
    }
    AdminComputerButton(
        session.adminText("computerPage.inUse.endLabel", "person" to person), NessieButtonVariant.Plain,
        destructive = true, busy = actions.busy == lease.id,
    ) {
        actions.computerWrite(lease.id, session.adminText("computerPage.errors.endUse")) {
            session.post("/api/v1/executors/executor-leases/${segment(lease.id)}/end")
        }
    }
}

/** The coding sessions the computer says are open, with Close for the person who connected it. */
@Composable
private fun AdminComputerOpenSessions(
    session: AdminSession,
    computerId: String,
    name: String,
    actions: PageActions,
) {
    AdminComputerLoad(
        session, key = actions.version, every = 20_000,
        load = { session.get(adminComputerPath(computerId, "/coding-sessions")) },
    ) { reply ->
        val rows = reply.rows("sessions").filter { it.text("status") in adminComputerOpenStatuses }
        val canClose = reply.optBoolean("canClose")
        if (reply.has("checked") && !reply.isNull("checked") && !reply.optBoolean("checked")) {
            NessieSection {
                NessieListRow(session.adminText("computerPage.sessions.unchecked"), titleLines = 6)
            }
        } else if (rows.isNotEmpty()) {
            NessieSection {
                NessieListRow(session.adminText("computerPage.sessions.running"))
                if (!canClose) {
                    NessieListRow(
                        session.adminText("computerPage.sessions.ownerCloses", "name" to name), titleLines = 6,
                    )
                }
            }
            rows.forEach { row ->
                key(row.text("sessionId")) {
                    AdminComputerOpenSession(session, computerId, row, canClose, actions)
                }
            }
        }
    }
}

private fun AdminSession.openSessionWords(row: JSONObject): String {
    val work = row.optJSONObject("ticketWork")
    var ticket = ""
    if (work != null) {
        val author = "author" to work.text("authorName")
        ticket = if (work.isNull("ticket")) adminText("computerPage.sessions.ticketHidden", author)
        else adminText("computerPage.sessions.ticketAuthor", author)
    }
    return devDetails(
        computerAgo(row.text("updatedAt")),
        ticket,
        if (row.text("origin") == "external") adminText("computerPage.sessions.existing") else "",
    )
}

@Composable
private fun AdminComputerOpenSession(
    session: AdminSession,
    computerId: String,
    row: JSONObject,
    canClose: Boolean,
    actions: PageActions,
) {
    val id = row.text("sessionId")
    val title = row.text("title")
    val waiting = row.text("status") == "waiting_for_input"
    val closing = row.optBoolean("closing")
    NessieSection {
        NessieListRow(
            title, subtitle = session.openSessionWords(row), subtitleLines = 4,
            accessory = NessieRowAccessory.Pill(
                if (waiting) session.adminText("computerPage.sessions.status.waiting")
                else session.adminText("computerPage.sessions.status.working"),
                if (waiting) NessieTone.Warning else NessieTone.Success,
            ),
            onClick = { session.open("/admin/computers/${segment(computerId)}/sessions/${segment(id)}") },
        )
    }
    if (!canClose || !row.canCloseCodingSession()) return
    AdminComputerButton(
        if (closing) session.adminText("computerPage.sessions.closing")
        else session.adminText("computerPage.sessions.closeLabel", "title" to title),
        NessieButtonVariant.Plain, destructive = true, busy = actions.busy == id,
    ) {
        if (!closing) actions.computerWrite(id, session.adminText("computerPage.errors.close")) {
            session.post(
                adminComputerPath(computerId, "/coding-sessions/close"),
                JSONObject().put("ownerKey", row.text("ownerKey")).put("sessionId", id),
            )
        }
    }
}
