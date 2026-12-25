package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import java.text.DateFormat
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import works.nessie.ui.*

private fun PageSession.work(key: String, vararg args: Pair<String, Any?>) =
    copy.text("ClientsWork", key, *args)

@Composable
internal fun ClientWorkPage(session: PageSession) {
    val actions = rememberActions()
    ClientsScreen(session, session.work("dashboard.title"), actions) {
        if (!session.clientsTeamMatches()) {
            PageNote(session.work("dashboard.lifecycle.error"))
        } else {
            PageButton(session.work("dashboard.refresh"), onClick = actions::refresh)
            val tab = session.clientsParam("tab").takeIf { it in listOf("assigned", "unassigned") } ?: "open"
            val inboxPage = session.clientsParam("inboxPage").toIntOrNull()?.coerceAtLeast(1) ?: 1
            val suggestionPage = session.clientsParam("suggestionPage").toIntOrNull()?.coerceAtLeast(1) ?: 1
            val range = session.clientsParam("range").takeIf { it in listOf("7", "30") } ?: "14"
            val dashboardPath = clientsQuery(
                "$CLIENTS_API/overview/dashboard",
                "teamId" to session.route.team,
                "tab" to tab,
                "inboxPage" to inboxPage.toString(),
                "suggestionPage" to suggestionPage.toString(),
                "days" to range,
                "tz" to TimeZone.getDefault().id,
            )
            var legacyFallback by remember(session.route.owner) { mutableStateOf(false) }
            if (legacyFallback) {
                ClientWorkLegacy(session, actions)
            } else {
                val read = readPage(session.route.owner to dashboardPath, actions.version) {
                    try {
                        session.get(dashboardPath)
                    } catch (error: PageFailure) {
                        if (error.code == "HTTP_404" || error.code == "HTTP_405") {
                            legacyFallback = true
                            JSONObject().put("_fallback", true)
                        } else throw error
                    }
                }
                ClientsRead(session, read, actions, session.work("accounts.error")) { bundle ->
                    if (bundle.optBoolean("_fallback")) return@ClientsRead
                    val directory = bundle.obj("directory")
                    val endpoints = directory.rows("endpoints").filter { it.text("teamId") == session.route.team }
                    val waiting = endpoints.filter {
                        it.text("provider") == "web" && it.isNull("activatedAt") && it.text("status") != "disconnected"
                    }
                    if (endpoints.size == waiting.size) {
                        WorkSetup(session, actions, waiting, directory.rows("availableMailboxes").filter {
                            it.text("teamId") == session.route.team
                        })
                    } else {
                        WorkOverview(session, actions, bundle)
                    }
                    val authoritiesSection = bundle.obj("authorities")
                    if (authoritiesSection.optBoolean("ok")) {
                        if (authoritiesSection.obj("data").rows("teams")
                                .any { it.id == session.route.team && it.optBoolean("canConfigure") }) {
                            ClientsLink(session.work("sales.edit")) { session.open("/comms/sales-lifecycle") }
                        }
                    } else {
                        WorkRead(session, actions, "/crm-authorities", "dashboard.lifecycle.error") { authorities ->
                            if (authorities.rows("teams").any { it.id == session.route.team && it.optBoolean("canConfigure") }) {
                                ClientsLink(session.work("sales.edit")) { session.open("/comms/sales-lifecycle") }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ClientWorkLegacy(session: PageSession, actions: PageActions) {
    WorkRead(session, actions, "/endpoints", "accounts.error") { data ->
        val endpoints = data.rows("endpoints").filter { it.text("teamId") == session.route.team }
        val waiting = endpoints.filter {
            it.text("provider") == "web" && it.isNull("activatedAt") && it.text("status") != "disconnected"
        }
        if (endpoints.size == waiting.size) {
            WorkSetup(session, actions, waiting, data.rows("availableMailboxes").filter {
                it.text("teamId") == session.route.team
            })
        } else {
            WorkOverview(session, actions, null)
        }
        WorkRead(session, actions, "/crm-authorities", "dashboard.lifecycle.error") { authorities ->
            if (authorities.rows("teams").any { it.id == session.route.team && it.optBoolean("canConfigure") }) {
                ClientsLink(session.work("sales.edit")) { session.open("/comms/sales-lifecycle") }
            }
        }
    }
}

private fun JSONObject?.sectionData(name: String): JSONObject? {
    val section = this?.optJSONObject(name) ?: return null
    return if (section.optBoolean("ok")) section.optJSONObject("data") else null
}

@Composable
private fun WorkRead(
    session: PageSession,
    actions: PageActions,
    path: String,
    failure: String,
    content: @Composable (JSONObject) -> Unit,
) {
    val read = readPage(session.route.owner to path, actions.version) { session.get(CLIENTS_API + path) }
    ClientsRead(session, read, actions, session.work(failure), content)
}

@Composable
private fun WorkSetup(
    session: PageSession,
    actions: PageActions,
    waiting: List<JSONObject>,
    mailboxes: List<JSONObject>,
) {
    var web by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    var domain by remember { mutableStateOf("") }
    var mailbox by remember { mutableStateOf("") }
    var invalidDomain by remember { mutableStateOf(false) }
    fun connect(path: String, body: JSONObject, resultKey: String, failure: String) {
        actions.submit(path, session.work(failure)) {
            val id = session.post(CLIENTS_API + path, body).text(resultKey)
            require(segment(id).isNotEmpty())
            session.open("/comms/accounts/" + segment(id))
        }
    }
    PageNote(session.work("setup.guide.lead"))
    NessieSection(title = session.work("setup.guide.channel.title")) {
        PageNote(session.work("setup.guide.channel.body"))
        waiting.forEach { endpoint ->
            ClientsLink(session.work("setup.guide.channel.webFinish"),
                session.work("setup.guide.channel.webWaiting", "label" to endpoint.clientsLabel())) {
                session.open("/comms/accounts/" + segment(endpoint.id))
            }
        }
        PageButton(session.work("accounts.add.webAction")) { web = !web }
        if (web) {
            ClientsField(session.work("website.add.nameLabel"), name) { name = it }
            ClientsField(session.work("website.add.domainLabel"), domain) { domain = it; invalidDomain = false }
            PageNote(session.work("website.add.domainHelp"))
            if (invalidDomain) PageNote(session.work("website.add.domainInvalid"))
            PageButton(session.work("website.add.create"), name.length <= 80 && actions.busy == null) {
                val host = domain.trim().lowercase()
                invalidDomain = host.isNotEmpty() && host != "localhost" &&
                    (host.length > 253 || !host.matches(Regex("""(\*\.)?([a-z0-9-]+\.)+[a-z0-9-]+""")))
                if (!invalidDomain) {
                    val body = clientsBody("label" to name.trim().ifEmpty { session.work("website.add.namePlaceholder") })
                    if (host.isNotEmpty()) body.put("domain", host)
                    connect("/website-chat", body, "endpointId", "website.add.createError")
                }
            }
        }
        if (mailboxes.isEmpty()) {
            PageNote(session.work("setup.guide.channel.mailboxFirst"))
            ClientsLink(session.work("setup.guide.channel.companyConnections")) { session.open("/admin/connections") }
        } else {
            ClientsPicker(session.work("accounts.add.mailboxLabel"), mailbox, mailboxes.map {
                it.id to session.work("accounts.add.mailboxOption",
                    "label" to it.clientsLabel(), "address" to it.text("address"))
            }) { mailbox = it }
            mailboxes.firstOrNull { it.id == mailbox }?.let { selected ->
                PageNote(if (selected.optBoolean("clientsOnly")) session.work(
                    "connections.emailAddresses.wizard.restrictedClientsLead", "address" to selected.text("address"),
                ) else session.work("accounts.enrollConsequence"))
                PageButton(session.work("accounts.enroll"), actions.busy == null) {
                    connect("/endpoints", clientsBody("mailboxConnectionId" to mailbox), "id", "accounts.enrollError")
                }
            }
        }
        ClientsLink(session.work("setup.guide.channel.add")) { session.open("/comms/accounts") }
    }
    NessieSection(title = session.work("setup.guide.answer.title")) {
        PageNote(session.work("setup.guide.answer.body"))
        PageNote(session.work("setup.guide.answer.services"))
        ClientsLink(session.work("setup.guide.answer.docs")) { session.open("/knowledge-base") }
        ClientsLink(session.work("setup.guide.answer.replies")) { session.open("/comms/saved-replies") }
        PageNote(session.work("setup.guide.answer.perChannel"))
    }
}

@Composable
private fun WorkSectionRead(
    session: PageSession,
    actions: PageActions,
    preloaded: JSONObject?,
    path: String,
    failure: String,
    content: @Composable (JSONObject) -> Unit,
) {
    if (preloaded != null) content(preloaded) else WorkRead(session, actions, path, failure, content)
}

@Composable
private fun WorkOverview(session: PageSession, actions: PageActions, preloaded: JSONObject?) {
    fun scope(path: String, vararg query: Pair<String, String>) =
        clientsQuery(path, "teamId" to session.route.team, *query)
    NessieSection(title = session.work("dashboard.lifecycle.title")) {
        WorkSectionRead(session, actions, preloaded.sectionData("lifecycle"), scope("/overview/lifecycle"),
            "dashboard.lifecycle.error") { value ->
            when (value.text("state")) {
                "ready" -> value.rows("stages").forEach { stage ->
                    ClientsLink(stage.clientsLabel(), stage.optInt("count").toString()) {
                        session.open(clientsQuery("/comms/customers", "stage" to stage.text("key")))
                    }
                }
                "needs_team" -> PageNote(session.work("dashboard.lifecycle.needsTeam"))
                "unavailable" -> PageNote(session.work("dashboard.lifecycle.unavailable",
                    "provider" to value.text("provider")))
                else -> PageNote(session.work("dashboard.lifecycle.notConfigured"))
            }
        }
    }
    val suggestionPage = session.clientsParam("suggestionPage").toIntOrNull()?.coerceAtLeast(1) ?: 1
    WorkSectionRead(session, actions, preloaded.sectionData("suggestions"),
        scope("/contact-suggestions", "status" to "open", "limit" to "5", "page" to suggestionPage.toString()),
        "suggestions.loadFailed") { data ->
        if (data.optInt("total") > 0) {
            NessieSection(title = session.work("suggestions.cardTitle", "count" to data.optInt("total"))) {
                data.rows("rows").forEach { ContactSuggestion(session, actions, it) }
                WorkPager(session, "suggestionPage", suggestionPage, data.optInt("pageCount"))
                ClientsLink(session.work("suggestions.viewAll")) { session.open("/comms/customers?view=suggestions") }
            }
        }
    }
    val tab = session.clientsParam("tab").takeIf { it in listOf("assigned", "unassigned") } ?: "open"
    val page = session.clientsParam("inboxPage").toIntOrNull()?.coerceAtLeast(1) ?: 1
    NessieSection(title = session.work("dashboard.inbox.title")) {
        WorkSectionRead(session, actions, preloaded.sectionData("queue"),
            scope("/overview/queue", "tab" to tab, "page" to page.toString()), "dashboard.inbox.error") { result ->
            ClientsPicker(session.work("dashboard.inbox.tabsLabel"), tab, listOf("open", "assigned", "unassigned").map {
                it to (session.work("dashboard.inbox.tabs.$it") + " (" + result.obj("counts").optInt(it) + ")")
            }) { session.clientsUpdate("tab" to it, "inboxPage" to "") }
            val rows = result.rows("rows")
            if (rows.isEmpty()) PageNote(session.work("dashboard.inbox.empty"))
            rows.forEach { row ->
                ClientsLink(row.text("customerLabel").ifEmpty { session.work("queue.unknownCustomer") },
                    row.obj("latestMessage").text("preview").ifEmpty { session.work("dashboard.inbox.noMessages") }) {
                    session.open("/comms/conversations/" + segment(row.id))
                }
            }
            WorkPager(session, "inboxPage", page, result.optInt("pageCount"))
            ClientsLink(session.work("dashboard.inbox.viewAll")) {
                session.open(clientsQuery("/comms/inbox", "view" to if (tab == "open") "all" else tab))
            }
        }
    }
    WorkMembers(session, actions, scope("/overview/team"), preloaded.sectionData("team"), preloaded.sectionData("presence"))
    val range = session.clientsParam("range").takeIf { it in listOf("7", "30") } ?: "14"
    NessieSection(title = session.work("dashboard.conversations.title")) {
        ClientsPicker(session.work("dashboard.conversations.rangeLabel"), range, listOf("7", "14", "30").map {
            it to session.work("dashboard.conversations.range", "count" to it)
        }) { session.clientsUpdate("range" to it) }
        WorkSectionRead(session, actions, preloaded.sectionData("trend"),
            scope("/overview/trend", "days" to range, "tz" to TimeZone.getDefault().id),
            "dashboard.conversations.error") { data ->
            val number = NumberFormat.getIntegerInstance(session.copy.locale)
            val percent = NumberFormat.getPercentInstance(session.copy.locale).apply { maximumFractionDigits = 1 }
            listOf("opened", "closed").forEach { kind ->
                val current = data.obj("totals").optInt(kind)
                val previous = data.obj("previous").optInt(kind)
                val difference = if (previous > 0) {
                    val delta = (current.toDouble() - previous) / previous
                    (if (delta > 0) "+" else "") + percent.format(delta)
                } else null
                NessieListRow(title = session.work("dashboard.conversations.$kind"),
                    meta = listOfNotNull(number.format(current), difference).joinToString(" · "))
            }
            val days = data.rows("days")
            val wireDay = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { isLenient = false }
            val date = DateFormat.getDateInstance(DateFormat.MEDIUM, session.copy.locale)
            fun dayLabel(day: JSONObject): String {
                val raw = day.text("date")
                return runCatching { date.format(checkNotNull(wireDay.parse(raw))) }.getOrDefault(raw)
            }
            val kinds = listOf("opened", "closed")
            NessieTrendChart(
                session.work("dashboard.conversations.chartLabel"),
                kinds.map { kind -> NessieTrendSeries(session.work("dashboard.conversations.$kind"),
                    if (kind == "opened") NessieTone.Info else NessieTone.Success) },
                days.map { day -> NessieTrendPoint(dayLabel(day), kinds.map { day.optInt(it).toDouble() }) },
            )
            var showDays by remember(range) { mutableStateOf(false) }
            NessieDisclosure(session.work("dashboard.conversations.chartLabel"), showDays, { showDays = it }) {
                for (day in days) NessieSection(title = dayLabel(day)) {
                    for (kind in kinds) {
                        NessieValueRow(session.work("dashboard.conversations.$kind"), number.format(day.optInt(kind)))
                    }
                }
            }
        }
    }
}

@Composable
private fun WorkMembers(
    session: PageSession,
    actions: PageActions,
    path: String,
    preloadedTeam: JSONObject? = null,
    preloadedPresence: JSONObject? = null,
) {
    NessieSection(title = session.work("dashboard.members.title")) {
        WorkSectionRead(session, actions, preloadedTeam, path, "dashboard.members.error") { data ->
            if (preloadedPresence != null) {
                val online = preloadedPresence.rows("users").associateBy { it.text("userId") }
                WorkMembersRows(session, data, online)
            } else {
                val presence = readPage(session.route.owner to "work-presence", actions.version) {
                    session.get("/api/v1/identity/presence").rows("users").associateBy { it.text("userId") }
                }
                ClientsRead(session, presence, actions, session.work("dashboard.members.error")) { online ->
                    WorkMembersRows(session, data, online)
                }
            }
        }
    }
}

@Composable
private fun WorkMembersRows(session: PageSession, data: JSONObject, online: Map<String, JSONObject>) {
    val states = listOf("online", "away", "offline")
    val status = session.clientsParam("memberStatus").takeIf { it in states }.orEmpty()
    fun state(row: JSONObject) = online[row.text("userId")]?.text("state").orEmpty().ifEmpty { "offline" }
    val members = data.rows("members").filter { status.isEmpty() || state(it) == status }
        .sortedWith(compareBy<JSONObject> { states.indexOf(state(it)) }
            .thenByDescending { it.optInt("openAssigned") }.thenBy { it.clientsLabel().lowercase() })
    val pages = ((members.size + 4) / 5).coerceAtLeast(1)
    val page = (session.clientsParam("memberPage").toIntOrNull() ?: 1).coerceIn(1, pages)
    ClientsPicker(session.work("dashboard.members.statusLabel"), status,
        listOf("" to session.work("dashboard.members.allStatuses")) +
            states.map { it to session.work("dashboard.members.status.$it") }) {
        session.clientsUpdate("memberStatus" to it, "memberPage" to "")
    }
    if (members.isEmpty()) PageNote(session.work(
        if (status.isEmpty()) "dashboard.members.empty" else "dashboard.members.noMatch",
    ))
    members.drop((page - 1) * 5).take(5).forEach { member ->
        val count = member.optInt("openAssigned")
        NessieListRow(title = member.clientsLabel().ifEmpty { session.work("common.unknownUser") },
            subtitle = session.work("dashboard.members.status." + state(member)))
        if (count > 0) NessieListRow(session.work("dashboard.inbox.tabsLabel"),
            meta = NumberFormat.getIntegerInstance(session.copy.locale).format(count),
            accessory = NessieRowAccessory.Chevron, onClick = {
                session.open(clientsQuery("/comms/inbox", "view" to "all",
                    "assignee" to member.text("userId")))
            })
    }
    WorkPager(session, "memberPage", page, pages)
}

@Composable
private fun WorkPager(session: PageSession, key: String, page: Int, pages: Int) {
    if (pages <= 1) return
    PageNote(session.work("common.pagination.pageOf", "page" to page, "total" to pages))
    PageButton(session.work("common.pagination.previous"), page > 1) {
        session.clientsUpdate(key to (page - 1).toString())
    }
    PageButton(session.work("common.pagination.next"), page < pages) {
        session.clientsUpdate(key to (page + 1).toString())
    }
}
