package works.nessie.chat

import android.content.Context
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import java.util.UUID
import org.json.JSONObject
import works.nessie.ui.*

/** What stops an agent somebody made, and what it still needs before it can do its job. */
@Composable
internal fun AdminAgentAttention(
    session: AdminSession, agent: AdminAgentRecord, open: (AdminAgentSection) -> Unit,
) {
    SuspendedMail(session, agent.id, open)
    if (session.viewer.isOwnerOrAdmin) StoppedTriggers(session, agent.id, open)
    FailedRuns(session, agent.id, open)
    Recruit(session, agent.id)
    val creator = agent.value.text("parentAgentId")
    if (creator.isNotEmpty()) Creator(session, creator)
}

@Composable
private fun SuspendedMail(session: AdminSession, agentId: String, open: (AdminAgentSection) -> Unit) {
    AdminAgentLoad(session, "/api/v1/comms/agents/${segment(agentId)}/mailbox", quiet = true) { answer ->
        val mailbox = answer.obj("data")
        if (mailbox.text("status") == "suspended") NessieSection {
            NessieListRow(
                session.adminText("agentPage.about.openEmailSettings"),
                subtitle = agentJoined(
                    session.adminText("agentPage.about.emailSuspended"), mailbox.text("statusReason"),
                ),
                leading = NessieRowLeading.Icon(NessieIconName.Mail), accessory = NessieRowAccessory.Chevron,
                subtitleLines = 4, onClick = { open(AdminAgentSection.Access) },
            )
        }
    }
}

@Composable
private fun FailedRuns(session: AdminSession, agentId: String, open: (AdminAgentSection) -> Unit) {
    AdminAgentLoad(session, AdminAgentPath.agent(agentId, "/run-failures"), quiet = true) { answer ->
        val count = answer.obj("data").rows("failures").size
        if (count > 0) NessieSection {
            NessieListRow(
                session.adminText("agentPage.about.seeFailures"),
                subtitle = if (count == 1) session.adminText("agentPage.about.oneRunFailed")
                else session.adminText("agentPage.about.runsFailed", "count" to session.agentWords.number(count)),
                leading = NessieRowLeading.Icon(NessieIconName.Warning), accessory = NessieRowAccessory.Chevron,
                onClick = { open(AdminAgentSection.Activity) },
            )
        }
    }
}

@Composable
private fun StoppedTriggers(session: AdminSession, agentId: String, open: (AdminAgentSection) -> Unit) {
    val path = "/api/v1/workflows/agents/${segment(agentId)}/triggers?state=live"
    AdminAgentLoad(session, path, quiet = true) { answer ->
        val count = answer.rows("data").count { it.text("status") in setOf("error", "needs_reauthorization") }
        if (count > 0) NessieSection {
            NessieListRow(
                session.adminText("agentPage.about.openSchedule"),
                subtitle = if (count == 1) session.adminText("agentPage.about.oneScheduleStopped")
                else session.adminText(
                    "agentPage.about.schedulesStopped", "count" to session.agentWords.number(count),
                ),
                leading = NessieRowLeading.Icon(NessieIconName.CalendarClock),
                accessory = NessieRowAccessory.Chevron, onClick = { open(AdminAgentSection.Schedule) },
            )
        }
    }
}

/** The agent that made this one, which the reader may not be able to see. */
@Composable
private fun Creator(session: AdminSession, id: String) {
    val purpose = session.adminText("agentPage.about.helperPurpose")
    val label = session.adminText("agentPage.about.helperOf") + " "
    val hidden = label + session.adminText("agentPage.about.hiddenParent")
    AdminAgentLoad(session, AdminAgentPath.agent(id), failure = hidden, missing = "$hidden $purpose") { answer ->
        val parent = AdminAgentRecord(answer.obj("data"))
        NessieSection {
            AdminAgentRow(
                session, label + parent.name, attachment = parent.picture(session.viewer), subtitle = purpose,
                onClick = { session.open("/admin/agents/" + segment(id)) },
            )
        }
    }
}

/** The first visit that finds everything done says so, and no later one. */
private object RecruitVisit {
    val current: String = UUID.randomUUID().toString()
}

/** The steps left before an agent hired from Nessie can do its job. */
@Composable
private fun Recruit(session: AdminSession, agentId: String) {
    val base = "/api/v1/agents/recruits/agents/" + segment(agentId)
    val actions = rememberAdminAgentActions(session)
    AdminAgentLoad(session, "$base/setup", actions.version, quiet = true) { answer ->
        val items = answer.obj("data").rows("items")
        if (answer.obj("data").text("recruitKey").isNotEmpty() && items.isNotEmpty()) {
            if (items.all { it.optBoolean("done") }) {
                val channel = items.firstOrNull { it.text("kind") == "project_channel" }?.text("channelId").orEmpty()
                RecruitReady(session, agentId, channel)
            } else {
                RecruitSteps(session, agentId, items, actions) { access, enabled ->
                    actions.run(access) {
                        session.put("$base/access/${segment(access)}", agentBody("enabled" to enabled))
                        actions.refresh()
                    }
                }
            }
        }
    }
}

@Composable
private fun RecruitReady(session: AdminSession, agentId: String, channel: String) {
    val context = LocalContext.current
    val store = remember { context.getSharedPreferences("nessie-admin-agents", Context.MODE_PRIVATE) }
    val name = "recruitSetupReady.$agentId"
    val first = remember(agentId) { store.getString(name, "").orEmpty() in setOf("", RecruitVisit.current) }
    if (!first) return
    LaunchedEffect(agentId) { store.edit().putString(name, RecruitVisit.current).apply() }
    NessieSection {
        NessieListRow(
            session.adminText("recruits.setup.ready"), subtitle = session.adminText("recruits.setup.readyOpen"),
            leading = NessieRowLeading.Icon(NessieIconName.CheckCircle),
            accessory = if (channel.isEmpty()) null else NessieRowAccessory.Chevron,
            onClick = if (channel.isEmpty()) null else ({ session.open("/channels/" + segment(channel)) }),
        )
    }
}

@Composable
private fun RecruitSteps(
    session: AdminSession, agentId: String, items: List<JSONObject>, actions: AdminAgentActions,
    change: (String, Boolean) -> Unit,
) {
    NessieSection(
        title = session.adminText("recruits.setup.title"), footer = session.adminText("recruits.setup.description"),
    ) {
        items.forEachIndexed { index, item ->
            key(index) {
                val access = item.text("access")
                val done = item.optBoolean("done")
                if (item.text("kind") == "access" && item.optBoolean("canAct")) {
                    NessieSwitchRow(
                        RecruitWords.access(session, access).offer, done, { change(access, it) },
                        detail = RecruitWords.step(session, item), isBusy = actions.busy == access,
                    )
                } else {
                    val address = RecruitWords.address(item, agentId)
                    NessieListRow(
                        RecruitWords.step(session, item),
                        leading = NessieRowLeading.Icon(if (done) NessieIconName.CheckCircle else NessieIconName.Clock),
                        accessory = if (address == null) null else NessieRowAccessory.Chevron, titleLines = 4,
                        onClick = if (address == null) null else ({ session.open(address) }),
                    )
                }
            }
        }
    }
    if (actions.problem != null) {
        AdminAgentNote(
            session.adminText("recruits.access.failed"), tone = NessieTone.Danger, onDismiss = { actions.clear() },
        )
    }
}

/** The words of each step, and where it is done. */
private object RecruitWords {
    class Access(val ask: String = "", val done: String = "", val offer: String = "", val todo: String = "")

    fun access(session: AdminSession, access: String): Access = when (access) {
        "lists" -> Access(
            session.adminText("recruits.access.lists.ask"), session.adminText("recruits.access.lists.done"),
            session.adminText("recruits.access.lists.offer"), session.adminText("recruits.access.lists.todo"),
        )
        "calendar_read" -> Access(
            session.adminText("recruits.access.calendarRead.ask"),
            session.adminText("recruits.access.calendarRead.done"),
            session.adminText("recruits.access.calendarRead.offer"),
            session.adminText("recruits.access.calendarRead.todo"),
        )
        "calendar_write" -> Access(
            session.adminText("recruits.access.calendarWrite.ask"),
            session.adminText("recruits.access.calendarWrite.done"),
            session.adminText("recruits.access.calendarWrite.offer"),
            session.adminText("recruits.access.calendarWrite.todo"),
        )
        "browser" -> Access(
            session.adminText("recruits.access.browser.ask"), session.adminText("recruits.access.browser.done"),
            session.adminText("recruits.access.browser.offer"), session.adminText("recruits.access.browser.todo"),
        )
        "email_read" -> Access(
            session.adminText("recruits.access.emailRead.ask"), session.adminText("recruits.access.emailRead.done"),
            session.adminText("recruits.access.emailRead.offer"),
            session.adminText("recruits.access.emailRead.todo"),
        )
        "email_subscribers" -> Access(
            session.adminText("recruits.access.emailSubscribers.ask"),
            session.adminText("recruits.access.emailSubscribers.done"),
            session.adminText("recruits.access.emailSubscribers.offer"),
            session.adminText("recruits.access.emailSubscribers.todo"),
        )
        else -> Access()
    }

    fun step(session: AdminSession, item: JSONObject): String {
        val done = item.optBoolean("done")
        val mine = item.optBoolean("canAct")
        return when (item.text("kind")) {
            "project_channel" -> when {
                done -> session.adminText("recruits.setup.projectChannel.done")
                mine -> session.adminText("recruits.setup.projectChannel.todo")
                else -> session.adminText("recruits.setup.projectChannel.ask")
            }
            "clients_role" -> when {
                done -> session.adminText("recruits.setup.clientsRole.done")
                item.optBoolean("needsRenewal") ->
                    if (mine) session.adminText("recruits.setup.clientsRole.renew")
                    else session.adminText("recruits.setup.clientsRole.askRenew")
                mine -> session.adminText("recruits.setup.clientsRole.todo")
                else -> session.adminText("recruits.setup.clientsRole.ask")
            }
            "research" -> when {
                done -> session.adminText("recruits.setup.research.done")
                !mine -> session.adminText("recruits.setup.research.ask")
                item.optBoolean("available") -> session.adminText("recruits.setup.research.todo")
                else -> session.adminText("recruits.setup.research.unavailable")
            }
            "client_records_connected" -> when {
                done -> session.adminText("recruits.setup.clientRecordsConnected.done")
                mine -> session.adminText("recruits.setup.clientRecordsConnected.todo")
                else -> session.adminText("recruits.setup.clientRecordsConnected.ask")
            }
            "client_records" -> when {
                done -> session.adminText("recruits.setup.clientRecords.done")
                mine -> session.adminText("recruits.setup.clientRecords.todo")
                else -> session.adminText("recruits.setup.clientRecords.ask")
            }
            "access" -> {
                val words = access(session, item.text("access"))
                if (done) words.done else if (mine) words.todo else words.ask
            }
            else -> session.adminText("recruits.setup.skillPublished.todo")
        }
    }

    fun address(item: JSONObject, agentId: String): String? {
        val kind = item.text("kind")
        if (!item.optBoolean("canAct") && kind != "skill_published") return null
        fun inside(place: String, id: String) = if (id.isEmpty()) place else place + "/" + segment(id)
        return when (kind) {
            "project_channel" ->
                item.text("channelId").let { if (it.isEmpty()) "/projects" else inside("/channels", it) }
            "clients_role" -> inside("/comms/accounts", item.text("endpointId"))
            "research" ->
                "/admin/apps/deep-water?tab=" + if (item.optBoolean("available")) "agents" else "connect"
            "client_records_connected" -> "/comms/crm-settings"
            "client_records" -> "/admin/agents/" + segment(agentId) + "?tab=access"
            "skill_published" -> inside("/admin/advanced/skills", item.text("skillId"))
            else -> null
        }
    }
}
