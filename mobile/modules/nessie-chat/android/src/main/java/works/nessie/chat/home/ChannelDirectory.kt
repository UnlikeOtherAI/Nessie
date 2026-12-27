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
    /** Work waiting in a project that is not a message: assigned work and knowledge. Reading does not clear it. */
    val attention: Int = 0,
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
    val tree: TreeHost? = null,
)
internal data class DirectoryGroup(
    val title: String, val rows: List<DirectoryRow>, val create: String? = null, val empty: String? = null,
    /** The same in every language, so a folded section stays folded (`useCookieBackedSidebarSections`). */
    val id: String = title,
) {
    val entries get() = rows.asSequence().flatMap { sequenceOf(it) + it.children.asSequence() }
}
/** What this person may make from the Channels menu, as the web's create menu decides (`CreateMenuTrigger`). */
internal data class CreationAccess(val agent: Boolean, val project: Boolean, val ticket: Boolean, val website: Boolean)

internal data class ChannelDirectory(
    val groups: List<DirectoryGroup>,
    /** The signed-in person's record, which holds the projects they starred. */
    val me: JSONObject,
    val favorites: Set<Star>,
    val alerts: Int,
    val teamName: String,
    /** The selected team's own picture, where its directory record has one. */
    val teamPhoto: String,
    val userName: String,
    val guest: Boolean,
    val canCreate: CreationAccess,
    /** The work waiting in each project that is not a message: assigned work and knowledge. */
    val attention: Map<String, Int>,
    val incomplete: Set<String> = emptySet(),
    val mailAccounts: List<JSONObject> = emptyList(),
    val inboxData: JSONObject = JSONObject(),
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
    val incomplete = mutableSetOf<String>()
    suspend fun <T> directoryPart(name: String, empty: T, fetch: suspend () -> T): T = try {
        fetch()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        if (error !is PageFailure || error.code !in setOf("HTTP_403", "HTTP_404")) incomplete.add(name)
        empty
    }
    val accounts = async {
        directoryPart("mail", emptyList()) { page("/api/v1/comms/mail/accounts").rows("data") }
    }
    val bundle = try {
        get("/api/v1/messaging/channels/home")
    } catch (error: PageFailure) {
        // An older server takes "home" for the id of a channel and calls it malformed.
        if (error.code in setOf("HTTP_400", "HTTP_404", "HTTP_405")) {
            return@coroutineScope directoryLegacy(accounts.await(), incomplete)
        }
        throw error
    }
    val serverIncomplete = bundle.optJSONArray("incomplete")?.cardStrings().orEmpty()
    incomplete.addAll(serverIncomplete)
    buildChannelDirectory(
        identity = bundle.obj("me"),
        rooms = bundle.rows("channels"),
        held = bundle.rows("projects"),
        memberList = bundle.rows("users"),
        roster = bundle.rows("agents"),
        favoriteRows = bundle.rows("favorites"),
        personal = bundle.obj("assistant"),
        lockedRooms = bundle.rows("locked"),
        alertSummary = bundle.obj("attention"),
        mailboxes = accounts.await(),
        mailSummary = JSONObject(),
        inboxData = bundle.obj("inboxUnread"),
        presenceData = bundle.obj("presence"),
        productList = bundle.rows("products"),
        incomplete = incomplete.toSet(),
    )
}

internal fun applyMailSummary(base: ChannelDirectory, summary: JSONObject, copy: PageCopy): ChannelDirectory {
    val updated = base.groups.map { group ->
        if (group.id != "inbox") group
        else group.copy(rows = inboxRows(copy, base.inboxData, base.mailAccounts, summary, "mail" in base.incomplete))
    }
    return base.copy(groups = updated)
}

private suspend fun PageSession.directoryLegacy(
    mailboxes: List<JSONObject>,
    incomplete: MutableSet<String>,
): ChannelDirectory = coroutineScope {
    val me = async { get("/api/auth/me") }
    val rooms = async { page("/api/v1/messaging/channels").rows("data") }
    val projects = async { page("/api/v1/tasks/projects").rows("data") }
    val users = async { page("/api/v1/identity/users").rows("data") }
    val agents = async { page("/api/v1/agents?scope=all").rows("data") }
    fun list(path: String) = async { homeOptional { page("/api/v1/$path").rows("data") }.orEmpty() }
    fun optional(path: String) = async { homeOptional { get("/api/v1/$path") } ?: JSONObject() }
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
    val inbox = async {
        directoryPart("inbox", JSONObject()) { get("/api/v1/messaging/channels/inbox/unread") }
    }
    val presence = optional("identity/presence")
    // The integrated products, whose chat assistants are pinned in Direct messages.
    val products = list("integrations/products")
    buildChannelDirectory(
        identity = me.await(),
        rooms = rooms.await(),
        held = projects.await(),
        memberList = users.await(),
        roster = agents.await(),
        favoriteRows = favorites.await(),
        personal = assistant.await(),
        lockedRooms = locked.await(),
        alertSummary = alerts.await(),
        mailboxes = mailboxes,
        mailSummary = JSONObject(),
        inboxData = inbox.await(),
        presenceData = presence.await(),
        productList = products.await(),
        incomplete = incomplete.toSet(),
    )
}

private suspend fun PageSession.buildChannelDirectory(
    identity: JSONObject,
    rooms: List<JSONObject>,
    held: List<JSONObject>,
    memberList: List<JSONObject>,
    roster: List<JSONObject>,
    favoriteRows: List<JSONObject>,
    personal: JSONObject,
    lockedRooms: List<JSONObject>,
    alertSummary: JSONObject,
    mailboxes: List<JSONObject>,
    mailSummary: JSONObject,
    inboxData: JSONObject,
    presenceData: JSONObject,
    productList: List<JSONObject>,
    incomplete: Set<String>,
): ChannelDirectory {
    val t = copy
    check(identity.obj("context").text("teamId") == route.team && identity.obj("user").id == route.user)
    val context = identity.obj("context")
    val guest = context.text("standing") == "guest"
    // No list of allowed sections means every section is allowed.
    val allowed = context.optJSONArray("allowedSections")?.cardStrings()?.toSet()
    fun may(section: String) = allowed == null || section in allowed
    val team = route.teams.firstOrNull { it.id == route.team }?.directoryName.orEmpty()
    // The selected team's directory record, as the iOS home finds it (`ChannelsHomeData.activeTeam`).
    val listed = identity.rows("uoaTeams")
    val teamRecord = listed.firstOrNull { it.optBoolean("active") }
        ?: listed.firstOrNull { it.text("teamId") == route.team || it.id == route.team }
        ?: identity.rows("memberships").flatMap { it.rows("projects") }.flatMap { it.rows("teams") }
            .firstOrNull { it.text("teamId") == route.team }
    val prefs = identity.obj("user").obj("preferences").rows("starred")
    val prefersTree = identity.obj("user").obj("preferences").text("navigationStyle") == "tree"
    val stars = (prefs.map { Star(it.text("type"), it.id) } +
        favoriteRows.map { Star(it.text("targetType"), it.text("targetId")) }).toSet()
    val presences = presenceData.rows("users")
    val live = presences.associate { it.text("userId") to it.text("state") }
    val statuses = presences.associate { it.text("userId") to it.text("statusEmoji") }
    val channels = rooms.filter {
        it.text("systemChannelType") != "client_channel" && it.text("scope") != "clients"
    }.sortedBy { it.text("createdAt") }
    val members = memberList.associateBy { it.id }
    val reach = agentReach(roster)
    val waiting = projAttention(alertSummary)
    val projectMap = held.associateBy { it.id }.toMutableMap()
    val visible = (channels + lockedRooms).filter { it.text("type") != "dm" }.distinctBy { it.id }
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
        // A conversation with nobody named on it is an agent's: a product's assistant or Nessie Support too.
        val agentsRoom = dm && person.isEmpty() && !item.optBoolean("isGroupDm")
        val star = when {
            Star("channel", id) in stars -> Star("channel", id)
            person.isNotEmpty() -> Star("user", person)
            agent != null -> Star("agent", agent.id)
            else -> Star("channel", id)
        }
        val title = listOfNotNull(label, statuses[person]?.takeIf(String::isNotEmpty)).joinToString(" ")
        return DirectoryRow(title, "/channels/" + segment(id), when {
            inaccessible -> NessieIconName.Lock
            // A protected room wears the lock, the web's one marker for it (`RoomVisibilityGlyph`). It still opens.
            !dm && item.text("visibility") == "protected" -> NessieIconName.Lock
            agent != null || isAssistant || agentsRoom -> NessieIconName.Bot
            item.optBoolean("isGroupDm") -> NessieIconName.Team
            dm -> NessieIconName.Person
            else -> NessieIconName.Channel
        }, item.optInt("unreadCount"), star = if (inaccessible) null else star, roomId = id,
            presence = live[person].orEmpty().ifEmpty { agent?.let { reach[it.id] }.orEmpty() },
            hint = if (person == route.user) t("you") else "", locked = inaccessible,
            portrait = when {
                !dm || inaccessible -> null
                agent != null -> directoryAgent(agent, route.user)
                person.isNotEmpty() -> directoryPerson(members[person], person)
                // No agent row stands behind it: the tile and glyph the web's `AgentAvatar` falls back to.
                agentsRoom -> DirectoryPortrait(emptyList(), "⚡")
                else -> null
            },
            latest = if (direct != null && item.optBoolean("startWithLatestConversation") && !inaccessible)
                DirectEntry(direct.id, item.text("defaultThreadId")) else null,
            // A product assistant's page draws no list of its conversations, so it keeps the tree.
            tree = agent?.takeIf { dm && !inaccessible &&
                (prefersTree || item.text("systemChannelType") == "external_agent") }
                ?.let { TreeHost(it.id, id, label) })
    }
    val favoritesByKey = linkedMapOf<Star, DirectoryRow>()
    val shared = mutableListOf<DirectoryRow>()
    val projectRows = mutableListOf<DirectoryRow>()
    val grouped = visible.filter { it.text("scope") != "standalone" }.groupBy { it.text("projectId") }
    for (project in projectMap.values.sortedBy { it.text("createdAt") }) {
        val key = Star("project", project.id)
        val all = grouped[project.id].orEmpty().map(::channel)
        val selected = all.filter { it.star in stars }
        // What waits in a project is its unread messages and the attention counts (`rows.tsx`, projectUnread). A
        // project listed in Starred counts its messages only.
        fun group(children: List<DirectoryRow>, waitingToo: Boolean = true) = DirectoryRow(project.directoryName,
            "/projects/" + segment(project.id), NessieIconName.Folder, children.sumOf { it.unread }, star = key,
            attention = if (waitingToo) waiting[project.id] ?: 0 else 0,
            children = children, portrait = directoryProject(project),
            hint = if (project.rows("sharedTeams").isEmpty()) "" else t("project.sharedWithOtherTeams"))
        if (key in stars) favoritesByKey[key] = group(all, waitingToo = false) else {
            if (selected.isNotEmpty()) favoritesByKey[requireNotNull(selected.first().star)] = group(selected, false)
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
    // Direct messages lists conversations, not a directory (`sidebar-dm-lists.ts`), in the web's order: the
    // assistant, the viewer, the products' assistants, the agents, the groups, then the other people.
    val assistants = productAssistants(productList, channels)
    val pinned = assistants.map { it.room.id }.toSet()
    val shown = uri.pathSegments
    val onScreen = if (shown.firstOrNull() == "channels") shown.getOrNull(1).orEmpty() else ""
    val now = System.currentTimeMillis()
    val own = mutableListOf<DirectoryRow>()
    val ofAgents = mutableListOf<DirectoryRow>()
    val ofGroups = mutableListOf<DirectoryRow>()
    val ofPeople = mutableListOf<DirectoryRow>()
    for (dm in dms) {
        val row = channel(dm)
        val assistant = dm.text("systemChannelType") == "personal_assistant"
        if (row.star in stars) favoritesByKey[requireNotNull(row.star)] = row
        else if (assistant || dm.id !in pinned && dm.listedInDirectMessages(row.unread, route.user, onScreen, now)) {
            when {
                assistant -> own.add(0, row)
                dm.text("dmUserId") == route.user -> own += row
                dm.text("dmUserId").isNotEmpty() -> ofPeople += row
                dm.optBoolean("isGroupDm") -> ofGroups += row
                else -> ofAgents += row
            }
        }
    }
    direct += own
    // A product's assistant keeps its own name and glyph, and has no readiness dot.
    for (assistant in assistants) {
        val plain = channel(assistant.room)
        val row = plain.copy(title = assistant.label, presence = "", tree = plain.tree?.copy(name = assistant.label),
            portrait = DirectoryPortrait(emptyList(), assistant.glyph))
        val star = row.star
        if (star != null && star in stars) favoritesByKey[star] = row else direct += row
    }
    direct += ofAgents + ofGroups + ofPeople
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
    val groups = listOfNotNull(
        DirectoryGroup(t("Inbox"), inboxRows(t, inboxData, mailboxes, mailSummary, "mail" in incomplete),
            when {
                "mail" in incomplete -> null
                mailboxes.any { it.optBoolean("canSend") && it.text("status") == "active" } ->
                    "/channels/inbox/mail/compose"
                else -> "/settings/accounts"
            }, id = "inbox"),
        if (favoritesByKey.isEmpty()) null else
            DirectoryGroup(t("Starred"), stars.mapNotNull(favoritesByKey::get), id = "starred"),
        DirectoryGroup(t("Projects"), projectRows, if (guest) null else "project",
            t("There are no projects in this team yet."), id = "projects"),
        if (guest) null else DirectoryGroup(t("Shared channels"), shared, "channel",
            t("There are no shared channels yet."), id = "channels"),
        DirectoryGroup(t("Direct messages"), direct, "message", id = "dms"),
    )
    val projectsAllowed = may("projects")
    return ChannelDirectory(groups, identity, stars, alertSummary.optInt("unreadCount"), team,
        teamRecord?.text("avatarImageUrl").orEmpty(), identity.obj("user").directoryName, guest,
        CreationAccess(agent = may("admin"), project = projectsAllowed && !guest,
            // A ticket needs a project to put it in.
            ticket = projectsAllowed && held.isNotEmpty(), website = !guest),
        waiting, incomplete, mailboxes, inboxData)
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
