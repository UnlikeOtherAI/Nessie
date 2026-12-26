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
            var useLegacy by remember(session.route.owner) { mutableStateOf(false) }
            if (useLegacy) {
                ClientWorkLegacy(session, actions)
            } else {
                val read = readPage(session.route.owner to dashboardPath, actions.version) {
                    try {
                        session.get(dashboardPath)
                    } catch (error: PageFailure) {
                        if (error.code == "HTTP_404" || error.code == "HTTP_405") {
                            useLegacy = true
                            null
                        } else throw error
                    }
                }
                ClientsRead(session, read, actions, session.work("accounts.error")) { bundle ->
                    if (bundle != null) {
                        WorkDashboardBundled(session, actions, bundle, tab, inboxPage, suggestionPage, range)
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
            WorkOverview(session, actions)
        }
        WorkRead(session, actions, "/crm-authorities", "dashboard.lifecycle.error") { authorities ->
            if (authorities.rows("teams").any { it.id == session.route.team && it.optBoolean("canConfigure") }) {
                ClientsLink(session.work("sales.edit")) { session.open("/comms/sales-lifecycle") }
            }
        }
    }
}

@Composable
private fun WorkDashboardBundled(
    session: PageSession,
    actions: PageActions,
    bundle: JSONObject,
    tab: String,
    inboxPage: Int,
    suggestionPage: Int,
    range: String,
) {
    val directory = bundle.obj("directory")
    val endpoints = directory.rows("endpoints").filter { it.text("teamId") == session.route.team }
    val waiting = endpoints.filter {
        it.text("provider") == "web" && it.isNull("activatedAt") && it.text("status") != "disconnected"
    }
    val authoritiesSection = bundle.obj("authorities")
    val authoritiesData = if (authoritiesSection.optBoolean("ok")) authoritiesSection.obj("data") else null
    if (endpoints.size == waiting.size) {
        WorkSetup(session, actions, waiting, directory.rows("availableMailboxes").filter {
            it.text("teamId") == session.route.team
        })
    } else {
        NessieSection(title = session.work("dashboard.lifecycle.title")) {
            val lifecycle = bundle.obj("lifecycle")
            if (lifecycle.optBoolean("ok")) {
                WorkLifecycle(session, actions, lifecycle.obj("data"), authoritiesData)
            } else {
                PageNote(session.work("dashboard.lifecycle.error"))
                PageButton(session.work("common.retry"), onClick = actions::refresh)
            }
        }
        val suggestions = bundle.obj("suggestions")
        if (suggestions.optBoolean("ok")) {
            val data = suggestions.obj("data")
            if (data.optInt("total") > 0) {
                NessieSection(title = session.work("suggestions.cardTitle", "count" to data.optInt("total"))) {
                    data.rows("rows").forEach { ContactSuggestion(session, actions, it) }
                    WorkPager(session, "suggestionPage", suggestionPage, data.optInt("pageCount"))
                    ClientsLink(session.work("suggestions.viewAll")) { session.open("/comms/customers?view=suggestions") }
                }
            }
        } else {
            PageNote(session.work("suggestions.loadFailed"))
        }
        val presenceSection = bundle.obj("presence")
        val online = if (presenceSection.optBoolean("ok")) {
            presenceSection.obj("data").rows("users").associateBy { it.text("userId") }
        } else null
        NessieSection(title = session.work("dashboard.inbox.title")) {
            val queue = bundle.obj("queue")
            if (queue.optBoolean("ok")) {
                val result = queue.obj("data")
                ClientsPicker(session.work("dashboard.inbox.tabsLabel"), tab, listOf("open", "assigned", "unassigned").map {
                    it to (session.work("dashboard.inbox.tabs.$it") + " (" + result.obj("counts").optInt(it) + ")")
                }) { session.clientsUpdate("tab" to it, "inboxPage" to "") }
                val rows = result.rows("rows")
                if (rows.isEmpty()) PageNote(session.work("dashboard.inbox.empty"))
                rows.forEach { row ->
                    val holder = row.optJSONObject("assignee")?.text("userId").orEmpty()
                    val state = online?.let { it[holder]?.text("state") ?: "offline" }.orEmpty()
                    WorkQueueRow(session, row, state) { session.open("/comms/conversations/" + segment(row.id)) }
                }
                WorkPager(session, "inboxPage", inboxPage, result.optInt("pageCount"))
                ClientsLink(session.work("dashboard.inbox.viewAll")) {
                    session.open(clientsQuery("/comms/inbox", "view" to if (tab == "open") "all" else tab))
                }
            } else {
                PageNote(session.work("dashboard.inbox.error"))
                PageButton(session.work("common.retry"), onClick = actions::refresh)
            }
        }
        NessieSection(title = session.work("dashboard.members.title")) {
            val teamSection = bundle.obj("team")
            if (teamSection.optBoolean("ok") && online != null) {
                WorkMembersContent(session, teamSection.obj("data"), online)
            } else {
                PageNote(session.work("dashboard.members.error"))
                PageButton(session.work("common.retry"), onClick = actions::refresh)
            }
        }
        NessieSection(title = session.work("dashboard.conversations.title")) {
            ClientsPicker(session.work("dashboard.conversations.rangeLabel"), range, listOf("7", "14", "30").map {
                it to session.work("dashboard.conversations.range", "count" to it)
            }) { session.clientsUpdate("range" to it) }
            val trend = bundle.obj("trend")
            if (trend.optBoolean("ok")) {
                WorkTrendContent(session, trend.obj("data"), range)
            } else {
                PageNote(session.work("dashboard.conversations.error"))
                PageButton(session.work("common.retry"), onClick = actions::refresh)
            }
        }
    }
    if (authoritiesData == null) {
        PageNote(session.work("dashboard.lifecycle.error"))
    } else if (authoritiesData.rows("teams").any { it.id == session.route.team && it.optBoolean("canConfigure") }) {
        ClientsLink(session.work("sales.edit")) { session.open("/comms/sales-lifecycle") }
    }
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
private fun WorkOverview(session: PageSession, actions: PageActions) {
    fun scope(path: String, vararg query: Pair<String, String>) =
        clientsQuery(path, "teamId" to session.route.team, *query)
    NessieSection(title = session.work("dashboard.lifecycle.title")) {
        WorkRead(session, actions, scope("/overview/lifecycle"), "dashboard.lifecycle.error") { value ->
            WorkLifecycle(session, actions, value)
        }
    }
    val suggestionPage = session.clientsParam("suggestionPage").toIntOrNull()?.coerceAtLeast(1) ?: 1
    WorkRead(session, actions, scope("/contact-suggestions", "status" to "open", "limit" to "5",
        "page" to suggestionPage.toString()), "suggestions.loadFailed") { data ->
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
        WorkRead(session, actions, scope("/overview/queue", "tab" to tab, "page" to page.toString()),
            "dashboard.inbox.error") { result ->
            ClientsPicker(session.work("dashboard.inbox.tabsLabel"), tab, listOf("open", "assigned", "unassigned").map {
                it to (session.work("dashboard.inbox.tabs.$it") + " (" + result.obj("counts").optInt(it) + ")")
            }) { session.clientsUpdate("tab" to it, "inboxPage" to "") }
            val rows = result.rows("rows")
            if (rows.isEmpty()) PageNote(session.work("dashboard.inbox.empty"))
            val online = workPresenceRead(session, actions)
            rows.forEach { row ->
                val holder = row.optJSONObject("assignee")?.text("userId").orEmpty()
                val state = online.value?.let { it[holder]?.text("state") ?: "offline" }.orEmpty()
                WorkQueueRow(session, row, state) { session.open("/comms/conversations/" + segment(row.id)) }
            }
            WorkPager(session, "inboxPage", page, result.optInt("pageCount"))
            ClientsLink(session.work("dashboard.inbox.viewAll")) {
                session.open(clientsQuery("/comms/inbox", "view" to if (tab == "open") "all" else tab))
            }
        }
    }
    WorkMembers(session, actions, scope("/overview/team"))
    val range = session.clientsParam("range").takeIf { it in listOf("7", "30") } ?: "14"
    NessieSection(title = session.work("dashboard.conversations.title")) {
        ClientsPicker(session.work("dashboard.conversations.rangeLabel"), range, listOf("7", "14", "30").map {
            it to session.work("dashboard.conversations.range", "count" to it)
        }) { session.clientsUpdate("range" to it) }
        WorkRead(session, actions, scope("/overview/trend", "days" to range, "tz" to TimeZone.getDefault().id),
            "dashboard.conversations.error") { data ->
            WorkTrendContent(session, data, range)
        }
    }
}

@Composable
private fun WorkTrendContent(session: PageSession, data: JSONObject, range: String) {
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
    NessieSeriesChart(
        session.work("dashboard.conversations.chartLabel"),
        days.map { day -> dayLabel(day) },
        kinds.map { kind ->
            NessieChartSeries(
                session.work("dashboard.conversations.$kind"),
                NessieChartTone.Status(if (kind == "opened") NessieTone.Info else NessieTone.Success),
                days.map { it.optInt(kind).toDouble() },
            )
        },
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

@Composable
private fun WorkMembers(session: PageSession, actions: PageActions, path: String) {
    NessieSection(title = session.work("dashboard.members.title")) {
        WorkRead(session, actions, path, "dashboard.members.error") { data ->
            val presence = workPresenceRead(session, actions)
            ClientsRead(session, presence, actions, session.work("dashboard.members.error")) { online ->
                WorkMembersContent(session, data, online)
            }
        }
    }
}

@Composable
private fun WorkMembersContent(session: PageSession, data: JSONObject, online: Map<String, JSONObject>) {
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
        WorkMemberRow(session, member, online[member.text("userId")]) {
            session.open(clientsQuery("/comms/inbox", "view" to "all",
                "assignee" to member.text("userId")))
        }
    }
    WorkPager(session, "memberPage", page, pages)
}

@Composable
private fun workPresenceRead(session: PageSession, actions: PageActions) =
    readPage(session.route.owner to "work-presence", actions.version) {
        session.get("/api/v1/identity/presence").rows("users").associateBy { it.text("userId") }
    }

/** Customers per stage from the team's CRM, or the one doorway that makes the row possible. */
@Composable
private fun WorkLifecycle(
    session: PageSession,
    actions: PageActions,
    value: JSONObject,
    preloadedAuthorities: JSONObject? = null,
) {
    when (value.text("state")) {
        "ready" -> {
            val total = maxOf(value.optInt("total"), 1)
            val share = NumberFormat.getPercentInstance(session.copy.locale).apply { maximumFractionDigits = 1 }
            val number = NumberFormat.getIntegerInstance(session.copy.locale)
            value.rows("stages").forEach { stage ->
                val count = stage.optInt("count")
                ClientsLink(stage.clientsLabel(),
                    number.format(count) + " · " + share.format(count.toDouble() / total)) {
                    session.open(clientsQuery("/comms/customers", "view" to "people",
                        "team" to value.text("teamId"), "stage" to stage.text("key")))
                }
            }
        }
        "needs_team" -> PageNote(session.work("dashboard.lifecycle.needsTeam"))
        "unavailable" -> {
            PageNote(session.work("dashboard.lifecycle.unavailable",
                "provider" to if (value.text("provider") == "deepcrm") "DeepCRM" else "HubSpot"))
            PageButton(session.work("dashboard.lifecycle.retry"), onClick = actions::refresh)
        }
        else -> {
            val renderNotConfigured: @Composable (JSONObject) -> Unit = { authorities ->
                PageNote(session.work("dashboard.lifecycle.notConfigured"))
                val configure = authorities.rows("teams").any {
                    it.id == session.route.team && it.optBoolean("canConfigure")
                }
                if (configure) PageButton(session.work("dashboard.lifecycle.setUp")) {
                    session.open("/admin/apps/deep-crm")
                } else PageNote(session.work("dashboard.lifecycle.askAdmin"))
            }
            if (preloadedAuthorities != null) {
                renderNotConfigured(preloadedAuthorities)
            } else {
                WorkRead(session, actions, "/crm-authorities", "dashboard.lifecycle.error", renderNotConfigured)
            }
        }
    }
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
