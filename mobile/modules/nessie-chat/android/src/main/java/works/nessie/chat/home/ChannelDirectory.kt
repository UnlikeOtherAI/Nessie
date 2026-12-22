package works.nessie.chat

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.NessieIconName

internal data class Star(val type: String, val id: String)
internal data class DirectoryRow(
    val title: String,
    val path: String,
    val icon: NessieIconName,
    val unread: Int = 0,
    val star: Star? = null,
    val roomId: String = "",
    val hint: String = "",
    val children: List<DirectoryRow> = emptyList(),
    val readScope: String? = null,
    val readId: String? = null,
    val presence: String = "",
    val settings: String = "",
    val canSend: Boolean = false,
    val locked: Boolean = false,
    val latest: DirectEntry? = null,
    val portrait: DirectoryPortrait? = null,
)
internal data class DirectoryGroup(
    val title: String, val rows: List<DirectoryRow>, val create: String? = null, val empty: String? = null,
) {
    val entries get() = rows.asSequence().flatMap { sequenceOf(it) + it.children.asSequence() }
}
internal data class ChannelDirectory(
    val groups: List<DirectoryGroup>,
    val preferences: List<JSONObject>,
    val favorites: Set<Star>,
    val alerts: Int,
    val teamName: String,
    val userName: String,
    val guest: Boolean,
    val incomplete: Set<String> = emptySet(),
) {
    fun awaits(path: String): Boolean = when {
        path == "/channels/inbox/all" || path.startsWith("/channels/inbox/mail/") -> "mail" in incomplete
        path.startsWith("/channels/inbox/") -> "inbox" in incomplete
        else -> "favorites" in incomplete
    }

    val allRows: List<DirectoryRow> get() = groups.flatMap { it.entries }
}

internal val JSONObject.directoryName: String get() = listOf("displayName", "label", "name", "title", "address", "email")
    .firstNotNullOfOrNull { text(it).takeIf(String::isNotBlank) }.orEmpty()

internal suspend fun <T> homeOptional(read: suspend () -> T): T? = try { read() }
    catch (cancel: CancellationException) { throw cancel }
    catch (_: Exception) { null }

internal suspend fun PageSession.directory(): ChannelDirectory = coroutineScope {
    val t = copy
    val me = async { get("/api/auth/me") }
    val rooms = async { page("/api/v1/messaging/channels").rows("data") }
    val projects = async { page("/api/v1/tasks/projects").rows("data") }
    val users = async { page("/api/v1/identity/users").rows("data") }
    val agents = async { page("/api/v1/agents?scope=all").rows("data") }
    fun list(path: String) = async { homeOptional { page("/api/v1/$path").rows("data") }.orEmpty() }
    fun optional(path: String) = async { homeOptional { get("/api/v1/$path") } ?: JSONObject() }
    // Unavailable auxiliary lists must not masquerade as authoritative removals.
    val incomplete = mutableSetOf<String>()
    suspend fun <T> directoryPart(name: String, empty: T, fetch: suspend () -> T): T = try {
        fetch()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        if (error !is PageFailure || error.code !in setOf("HTTP_403", "HTTP_404")) incomplete.add(name)
        empty
    }
    val favorites = async {
        directoryPart("favorites", emptyList()) { page("/api/v1/messaging/favorites").rows("data") }
    }
    val assistant = optional("messaging/personal-assistant")
    val locked = list("messaging/channels/locked")
    val alerts = optional("messaging/alerts/summary")
    val accounts = async {
        directoryPart("mail", emptyList()) { page("/api/v1/comms/mail/accounts").rows("data") }
    }
    val summary = optional("comms/mail/accounts/summary")
    val inbox = async {
        directoryPart("inbox", JSONObject()) { get("/api/v1/messaging/channels/inbox/unread") }
    }
    val presence = optional("identity/presence")
    val identity = me.await()
    check(identity.obj("context").text("teamId") == route.team && identity.obj("user").id == route.user)
    val guest = identity.obj("context").text("standing") == "guest"
    val team = route.teams.firstOrNull { it.id == route.team }?.directoryName.orEmpty()
    val prefs = identity.obj("user").obj("preferences").rows("starred")
    val stars = (prefs.map { Star(it.text("type"), it.id) } +
        favorites.await().map { Star(it.text("targetType"), it.text("targetId")) }).toSet()
    val live = presence.await().rows("users").associate { it.text("userId") to it.text("state") }
    val channels = rooms.await().filter {
        it.text("systemChannelType") != "client_channel" && it.text("scope") != "clients"
    }.sortedBy { it.text("createdAt") }
    val members = users.await().associateBy { it.id }
    val roster = agents.await()
    val personal = assistant.await()
    val projectMap = projects.await().associateBy { it.id }.toMutableMap()
    val visible = (channels + locked.await()).filter { it.text("type") != "dm" }.distinctBy { it.id }
    visible.forEach { room ->
        val id = room.text("projectId")
        if (id.isNotEmpty() && room.text("scope") != "standalone" && id !in projectMap) {
            projectMap[id] = JSONObject().put("id", id).put("name", room.text("projectName"))
        }
    }
    val regular = channels.map { it.id }.toSet()
    fun channel(item: JSONObject): DirectoryRow {
        val id = item.id
        val person = item.text("dmUserId")
        val dm = item.text("type") == "dm"
        val isAssistant = item.text("systemChannelType") == "personal_assistant"
        val direct = directAgent(item, roster, personal)
        val agent = direct ?: if (dm && person.isEmpty() && !item.optBoolean("isGroupDm")) roster.find { a ->
            a.id == item.text("agentId") || a.rows("channels").any { it.id == id || it.text("channelId") == id }
        } else null
        val inaccessible = id !in regular
        val label = members[person]?.directoryName ?: agent?.directoryName ?: item.directoryName
        val star = when {
            Star("channel", id) in stars -> Star("channel", id)
            person.isNotEmpty() -> Star("user", person)
            agent != null -> Star("agent", agent.id)
            else -> Star("channel", id)
        }
        return DirectoryRow(label, "/channels/" + segment(id), when {
            inaccessible -> NessieIconName.Lock
            agent != null || isAssistant -> NessieIconName.Bot
            item.optBoolean("isGroupDm") -> NessieIconName.Team
            dm -> NessieIconName.Person
            else -> NessieIconName.Channel
        }, item.optInt("unreadCount"), if (inaccessible) null else star, id,
            presence = live[person].orEmpty(), locked = inaccessible,
            portrait = when {
                !dm || inaccessible -> null
                agent != null -> directoryAgent(agent, route.user)
                person.isNotEmpty() -> directoryPerson(members[person], person)
                else -> null
            },
            latest = if (direct != null && item.optBoolean("startWithLatestConversation") && !inaccessible)
                DirectEntry(direct.id, item.text("defaultThreadId")) else null)
    }
    val favoritesByKey = linkedMapOf<Star, DirectoryRow>()
    val shared = mutableListOf<DirectoryRow>()
    val projectRows = mutableListOf<DirectoryRow>()
    val grouped = visible.filter { it.text("scope") != "standalone" }.groupBy { it.text("projectId") }
    for (project in projectMap.values.sortedBy { it.text("createdAt") }) {
        val key = Star("project", project.id)
        val all = grouped[project.id].orEmpty().map(::channel)
        val selected = all.filter { it.star in stars }
        fun group(children: List<DirectoryRow>) = DirectoryRow(project.directoryName,
            "/projects/" + segment(project.id), NessieIconName.Folder, children.sumOf { it.unread }, key,
            children = children, portrait = directoryProject(project))
        if (key in stars) favoritesByKey[key] = group(all) else {
            if (selected.isNotEmpty()) favoritesByKey[requireNotNull(selected.first().star)] = group(selected)
            if (selected.size < all.size || all.isEmpty()) projectRows += group(all - selected.toSet())
        }
    }
    for (row in visible.filter { it.text("scope") == "standalone" }.map(::channel)) {
        if (row.star in stars) favoritesByKey[requireNotNull(row.star)] = row else shared += row
    }
    val direct = mutableListOf<DirectoryRow>()
    val dms = channels.filter { it.text("type") == "dm" }
    if (dms.none { it.text("systemChannelType") == "personal_assistant" }) {
        val id = personal.obj("agent").id
        val row = DirectoryRow(personal.obj("agent").directoryName.ifEmpty { t("Assistant") },
            "assistant", NessieIconName.Bot, portrait = directoryAgent(personal.obj("agent"), route.user),
            star = id.takeIf(String::isNotEmpty)?.let { Star("agent", it) })
        if (row.star in stars) favoritesByKey[requireNotNull(row.star)] = row else direct += row
    }
    for (dm in dms.sortedBy { when {
        it.text("systemChannelType") == "personal_assistant" -> 0
        it.text("dmUserId") == route.user -> 1
        it.text("dmUserId").isEmpty() -> 2
        else -> 3
    } }) {
        val row = channel(dm)
        val last = parseTime(dm.text("lastMessageAt"))?.time ?: 0
        if (row.star in stars) favoritesByKey[requireNotNull(row.star)] = row
        else if (row.unread > 0 || dm.text("dmUserId").isEmpty() || dm.text("dmUserId") == route.user ||
            System.currentTimeMillis() - last < 14L * 86_400_000) direct += row
    }
    for (star in stars + Star("user", route.user)) {
        if (star in favoritesByKey || star.type !in setOf("user", "agent")) continue
        if (star.type == "user" && dms.any { it.text("dmUserId") == star.id }) continue
        val person = (if (star.type == "user") members[star.id] else roster.find { it.id == star.id }) ?: continue
        val row = DirectoryRow(person.directoryName, star.type + ":" + star.id,
            if (star.type == "user") NessieIconName.Person else NessieIconName.Bot, star = star,
            presence = live[star.id].orEmpty(),
            portrait = if (star.type == "user") directoryPerson(person, star.id) else directoryAgent(person, route.user))
        if (star in stars) favoritesByKey[star] = row else direct.add(minOf(1, direct.size), row)
    }
    val mailboxes = accounts.await()
    val groups = listOfNotNull(
        DirectoryGroup(t("Inbox"), inboxRows(t, inbox.await(), mailboxes, summary.await(), "mail" in incomplete),
            when {
                "mail" in incomplete -> null
                mailboxes.any { it.optBoolean("canSend") && it.text("status") == "active" } ->
                    "/channels/inbox/mail/compose"
                else -> "/settings/accounts"
            }),
        if (favoritesByKey.isEmpty()) null else DirectoryGroup(t("Starred"), stars.mapNotNull(favoritesByKey::get)),
        DirectoryGroup(t("Projects"), projectRows, if (guest) null else "project", t("There are no projects in this team yet.")),
        if (guest) null else DirectoryGroup(t("Shared channels"), shared, "channel",
            t("There are no shared channels yet.")),
        DirectoryGroup(t("Direct messages"), direct, "message"),
    )
    ChannelDirectory(groups, prefs, stars, alerts.await().optInt("unreadCount"), team, identity.obj("user").directoryName, guest, incomplete.toSet())
}

private fun inboxRows(copy: PageCopy, inbox: JSONObject, accounts: List<JSONObject>, summary: JSONObject,
    loadingMail: Boolean) = buildList {
    val mail = accounts.filter { it.optBoolean("canRead") || it.text("status") == "needs_reauthorization" }
    val counts = summary.rows("accounts").associateBy { it.text("source") + ":" + it.text("accountId") }
    if (mail.size > 1) add(DirectoryRow(copy("All Inboxes"), "/channels/inbox/all", NessieIconName.Mailboxes,
        counts.values.sumOf { it.optInt("unreadCount") }))
    if (!loadingMail && mail.isEmpty()) add(DirectoryRow(copy("Connect email"), "/settings/accounts", NessieIconName.Mail))
    mail.forEach { account ->
        val source = account.text("source")
        val id = segment(account.id)
        val info = counts[source + ":" + account.id]
        val scope = account.text("scope")
        val settings = if (source == "mailbox") {
            (if (scope == "personal") "/settings/accounts/" else "/admin/connections/") + "mailbox:" + id
        } else "/settings/accounts/comms:" + id
        val status = info?.text("status").orEmpty().ifEmpty { account.text("status") }
        val label = account.directoryName
        val hint = listOfNotNull(account.text("address").takeIf { it.isNotEmpty() && it != label },
            if (scope == "personal") copy("Only you") else null,
            when (status) {
                "needs_reauthorization" -> copy("Needs reauthorization")
                "degraded" -> copy("Connection issue")
                else -> null
            }).joinToString(" · ")
        add(DirectoryRow(label, "/channels/inbox/mail/" + segment(source) + "/" + id, NessieIconName.Mail,
            info?.optInt("unreadCount") ?: 0, hint = hint, settings = settings, canSend = account.optBoolean("canSend")))
    }
    add(DirectoryRow(copy("Threads"), "/channels/inbox/threads", NessieIconName.Conversations,
        inbox.optInt("threadsUnreadTotal"), readScope = "threads"))
    fun children(list: List<JSONObject>) = list.map { child ->
        val id = child.text("channelId")
        DirectoryRow(child.directoryName, child.text("href").ifEmpty { "/channels/" + segment(id) },
            NessieIconName.Channel, child.optInt("unreadCount"), hint = child.text("preview"),
            readScope = "channel", readId = id)
    }
    inbox.rows("projects").filter { it.optInt("unreadCount") > 0 }.forEach {
        val id = it.text("projectId")
        add(DirectoryRow(it.directoryName, "/channels/inbox/projects/" + segment(id), NessieIconName.Folder,
            it.optInt("unreadCount"), children = children(it.rows("channels")), readScope = "project", readId = id))
    }
    for ((key, title) in listOf("direct" to "Direct", "shared" to "Shared")) {
        val rows = children(inbox.rows(key))
        val total = inbox.optInt(key + "UnreadTotal")
        if (total > 0 || rows.isNotEmpty()) add(DirectoryRow(copy(title), "/channels/inbox/$key",
            NessieIconName.Inbox, total, children = rows, readScope = key))
    }
}

internal suspend fun PageSession.openDirectoryItem(row: DirectoryRow) {
    val path = row.path
    // Selecting the same agent from its open thread returns to its list.
    if (row.latest != null && uri.path?.startsWith("$path/threads/") != true) {
        // Use one activity-ordered page across ongoing work and ordinary chats.
        // An unavailable summary list still leaves the agent's home reachable.
        val latest = homeOptional {
            val endpoint = "/api/v1/agents/${segment(row.latest.agent)}/conversation-summaries"
            val summaries = page(conversationQuery(endpoint, "channelId" to row.roomId, "limit" to "15"))
            summaries.rows("data").firstOrNull { item ->
                row.latest.accepts(row.roomId, item.obj("channel").id, item.text("agentId"),
                    item.id, item.opt("isGeneral") as? Boolean)
            }?.id
        }
        return open(if (latest == null) path else "$path/threads/${segment(latest)}")
    }
    if (path.startsWith("/")) return open(path)
    val id = segment(path.substringAfter(':'))
    val result = when (path.substringBefore(':')) {
        "user" -> post("/api/v1/messaging/dm/$id", JSONObject())
        "agent" -> post("/api/v1/messaging/channels/conversations", JSONObject()
            .put("agentIds", JSONArray().put(id)).put("userIds", JSONArray()))
        "assistant" -> post("/api/v1/messaging/personal-assistant/bootstrap", JSONObject()).obj("channel")
        else -> throw PageFailure("BAD_TARGET")
    }
    check(result.id.isNotEmpty())
    open("/channels/" + segment(result.id))
}
