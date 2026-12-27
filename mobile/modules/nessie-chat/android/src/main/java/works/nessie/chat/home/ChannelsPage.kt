package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.clearAndSetSemantics
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal fun PageRoute.preferenceKey(key: String) =
    JSONArray(listOf(origin, user, organization, team, key)).toString()

internal val LocalPagePresented = compositionLocalOf { true }

@Composable
internal fun ChannelsPage(
    session: PageSession, width: Int = 0, minimum: Int = 0, resize: ((Int) -> Unit)? = null,
) {
    var resizing by remember { mutableStateOf(false) }
    val t = session.copy
    val context = LocalContext.current
    val actions = rememberActions()
    val read = readPage(session.route.owner, actions.version) {
        withTimeoutOrNull(30_000L) { session.directory() } ?: error("Directory timed out")
    }
    var mailSummary by remember(session.route.owner) { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(session.route.owner, actions.version, read.value?.mailAccounts?.isNotEmpty()) {
        if (read.value?.mailAccounts.isNullOrEmpty()) return@LaunchedEffect
        homeOptional { session.get("/api/v1/comms/mail/accounts/summary") }?.let { mailSummary = it }
    }
    val data = remember(read.value, mailSummary) {
        val base = read.value ?: return@remember null
        val summary = mailSummary ?: return@remember base
        applyMailSummary(base, summary, t)
    }
    val pictures = rememberPictures(session, LocalGrantRevision.current)
    val palette = LocalPagePalette.current
    val failure = t("Could not complete this action. Try again.")
    val focus = palette["focus"] == "true"
    val settings = remember { PersonStore.preferences(context, PersonPreferences.Menu) }
    val recent = rememberRecentChannels(settings, session.route.preferenceKey("recent"), data?.allRows.orEmpty())
    var showRecent by remember(session.route.owner) { mutableStateOf(false) }
    val orderKey = session.route.preferenceKey("mail")
    val collapseKey = session.route.preferenceKey("collapsed")
    val expansionKey = session.route.preferenceKey("expandedInbox")
    var collapsed by remember(collapseKey) { mutableStateOf(settings.getStringSet(collapseKey, emptySet()).orEmpty().toSet()) }
    var order by remember(orderKey) { mutableStateOf(settings.getString(orderKey, "").orEmpty().split('|')) }
    var expanded by remember(expansionKey) {
        mutableStateOf(settings.getStringSet(expansionKey, emptySet()).orEmpty().toSet())
    }
    fun toggleInbox(path: String) {
        expanded = if (path in expanded) expanded - path else expanded + path
        settings.edit().putStringSet(expansionKey, expanded).apply()
    }
    val treeKey = session.route.preferenceKey("agentsExpanded")
    var opened by remember(treeKey) {
        mutableStateOf(runCatching { JSONObject(settings.getString(treeKey, "").orEmpty()) }.getOrDefault(JSONObject()))
    }
    val branches = remember(session.route.owner) { mutableMapOf<String, TreeBranch>() }
    fun toggleTree(agent: String, open: Boolean) {
        opened = JSONObject(opened.toString()).put(agent, open)
        if (!open) branches.remove(agent)
        settings.edit().putString(treeKey, opened.toString()).apply()
    }
    var filter by remember { mutableStateOf("") }
    var showSearch by remember { mutableStateOf(false) }
    PageBackHandler(session, showSearch) { showSearch = false; filter = "" }
    var menu by remember { mutableStateOf<DirectoryRow?>(null) }
    fun closeOrOpen(key: String) {
        collapsed = if (key in collapsed) collapsed - key else collapsed + key
        settings.edit().putStringSet(collapseKey, collapsed).apply()
    }
    var handoff by remember(session.route.owner) { mutableStateOf<LaunchChoice?>(null) }
    fun clearHandoff() {
        handoff = null
        ChannelsLaunchCache.cancel()
    }
    fun create(type: String) {
        clearHandoff()
        if (type.startsWith("/")) session.open(type) else session.emit("create", type)
    }
    fun open(row: DirectoryRow) {
        clearHandoff()
        actions.submit(row.path, failure) { session.openDirectoryItem(row) }
    }
    // A fast network can return the live directory before Expo has switched
    // the navigation handler from the launch menu to this owner.
    val presented = LocalPagePresented.current
    LaunchedEffect(data, presented, ChannelsLaunchCache.queued, actions.busy, read.loading, read.failed) {
        if (session.uri.path == "/channels" && data != null && presented && actions.busy == null &&
            !read.loading && !read.failed) {
            when (val choice = ChannelsLaunchCache.take(session.route, data)) {
                is LaunchChoice.Open -> open(choice.row)
                null -> Unit
                else -> handoff = choice
            }
        }
    }
    LaunchedEffect(data, presented) {
        if (data != null && presented && data.incomplete.isEmpty()) ChannelsLaunchCache.save(context, session, data)
    }
    LaunchedEffect(session.route.revision) {
        var cursor = ""
        var backoff = 1000L
        // A first connection replays what the server still holds: a burst lands as one read a second.
        val changed = Channel<Unit>(Channel.CONFLATED)
        launch {
            for (signal in changed) {
                actions.refresh()
                delay(1000)
            }
        }
        while (isActive && session.active()) {
            try {
                session.events("/api/v1/messaging/events/stream", cursor).collect { event ->
                    if (event.cursor.isNotBlank()) cursor = event.cursor
                    if (event.name != "connected") changed.trySend(Unit)
                    backoff = 1000
                }
            } catch (cancel: CancellationException) { throw cancel }
            catch (error: PageFailure) { if (error.code == "HTTP_401") return@LaunchedEffect }
            catch (_: Exception) { /* Reconnect with the last delivered cursor. */ }
            delay(backoff)
            backoff = (backoff * 2).coerceAtMost(30000)
        }
    }
    val groups = remember(data, order) {
        data?.groups.orEmpty().map { group ->
            val sorted = group.rows.filter { it.settings.isNotEmpty() }
                .sortedBy { order.indexOf(it.path).takeIf { i -> i >= 0 } ?: Int.MAX_VALUE }.iterator()
            group.copy(rows = group.rows.map { if (it.settings.isEmpty()) it else sorted.next() })
        }
    }
    val mail = groups.flatMap { it.rows }.filter { it.settings.isNotEmpty() }.map { it.path }
    // The core publishes the selected team's picture; before it has, the team's directory record has it.
    val teamPhoto = palette["teamPhoto"].orEmpty().takeIf { palette["teamContextId"] == session.route.team }
        ?.ifEmpty { null } ?: data?.teamPhoto.orEmpty()
    NessieScope(NessieScopeKind.Navigation) {
        NessieScreen(scrolls = false, spacing = NessieSpace.s0, onRefresh = { actions.refresh() }, topBar = {
            Box(Modifier.fillMaxWidth()) {
                val teamName = data?.teamName?.ifEmpty { null } ?: palette["teamName"]?.ifBlank { null }
                    ?: t("Channels")
                val offers = data?.canCreate
                PageTopBar(teamName, subtitle = data?.userName,
                leading = teamLeading(session.copy) { session.emit(it) },
                actions = listOf(
                    NessieBarAction(NessieIconName.Search, t("Search")) { showSearch = !showSearch; filter = "" },
                    alertsAction(t, shellAlertCount(palette, data?.alerts ?: 0), session::open)),
                // Unread news is what brings Account out of the overflow, as the outermost button.
                primary = (palette["unreadNews"]?.toIntOrNull() ?: 0).takeIf { it > 0 }?.let { news ->
                    NessieBarAction(NessieIconName.Person, t("Account"), news) { session.emit("account") }
                },
                overflow = listOf(listOfNotNull(
                    resize?.let { NessieMenuItem(t("Resize sidebar")) { resizing = !resizing } },
                    if (recent.isEmpty()) null else recentChannelsItem(t) { showRecent = true },
                    NessieMenuItem(t("Account"), NessieIconName.Person) { session.emit("account") },
                    NessieMenuItem(t("Switch team"), NessieIconName.Team) { session.emit("team-picker") },
                    NessieMenuItem(t("Focus mode"), isSelected = focus) { session.emit("focus") }),
                    // The web's create menu, in its order, with its rules: a ticket needs a project, an agent
                    // the Admin section (`CreateMenuTrigger`).
                    listOfNotNull(t("New message") to "message",
                        if (offers?.ticket == true) t("New ticket") to "ticket" else null,
                        t("New channel") to "channel",
                        if (offers?.project == true) t("New project") to "project" else null,
                        if (offers?.website == true) session.docs("design.website.title") to "website" else null,
                        if (offers?.agent == true) t("New agent") to "agent" else null).map { (title, id) ->
                        NessieMenuItem(title) { create(id) }
                    }))
                BarTeamPicture(teamName, teamPhoto)
            }
        }) {
            if (resizing && resize != null) {
                NessieStepper(t("Resize sidebar"), width, resize, min = minimum, max = 40)
            }
            if (showSearch) NessieSearchField(filter, { filter = it }, Modifier.padding(NessieSpace.s12))
            if (read.loading && data == null) NessieSpinner(label = t("Loading…"))
            if (read.failed) NessieErrorState(t("Channels could not load"), onRetry = actions::refresh)
            if (!read.failed && !read.loading && handoff == null && data?.incomplete?.contains("mail") == true) {
                NessieErrorState(session.mail("mail.accountsError"), layout = NessieStateLayout.Inline, onRetry = actions::refresh)
            }
            if (!read.failed && !read.loading && handoff != null) {
                if (handoff == LaunchChoice.Retry) {
                    NessieErrorState(t("Channels could not load"), layout = NessieStateLayout.Inline, onRetry = actions::refresh)
                    NessieLink(t("Cancel"), onClick = ::clearHandoff)
                } else {
                    NessieNotice(t("launch.unavailable"))
                    NessieLink(t("Close"), onClick = ::clearHandoff)
                }
            }
            actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
            LazyColumn(Modifier.fillMaxSize()) {
                for (group in groups) {
                    // Keyed by the section, not its place: Starred coming or going must not reopen a folded section.
                    val key = "group-" + group.id
                    val isOpen = key !in collapsed || filter.isNotBlank()
                    val displayed = if (filter.isBlank()) group.rows else group.rows
                        .flatMap { listOf(it) + it.children }.filter { it.title.contains(filter.trim(), true) }
                    if (filter.isNotBlank() && displayed.isEmpty()) continue
                    item(key) {
                        NessieSectionHeader(group.title,
                            count = group.rows.sumOf { it.unread + it.attention }.takeIf { !focus && it > 0 },
                            isExpanded = isOpen, onToggle = { closeOrOpen(key) }, trailing = {
                                if (group.rows.any { it.unread > 0 && it.roomId.isNotEmpty() || it.star?.type == "project" && it.unread > 0 }) {
                                    NessieIconButton(NessieIconName.MarkRead, t("Mark all read"), {
                                        actions.submit(key, failure) {
                                            session.readRooms(group.rows)
                                            actions.refresh()
                                        }
                                    })
                                }
                                group.create?.let { type ->
                                    val label = when (type) {
                                        "message" -> "New message"
                                        "channel" -> "New channel"
                                        "project" -> "New project"
                                        "/settings/accounts" -> "Connect email"
                                        else -> "New email"
                                    }
                                    NessieIconButton(NessieIconName.Plus, t(label), { create(type) })
                                }
                            })
                    }
                    if (!isOpen) continue
                    if (displayed.isEmpty() && group.empty != null) item { PageNote(group.empty) }
                    itemsIndexed(displayed, key = { pos, row -> "$key-$pos-" + row.path }) { _, row ->
                        val project = row.star?.type == "project"
                        val expandable = filter.isBlank() && (row.children.isNotEmpty() || row.settings.isNotEmpty())
                        val isExpanded = if (project) row.path !in collapsed else row.path in expanded
                        val host = row.tree.takeIf { filter.isBlank() }
                        val treeOpen = host != null && if (opened.has(host.agent)) opened.optBoolean(host.agent)
                            else session.uri.pathSegments.getOrNull(1) == host.channel
                        DirectoryEntry(row, pictures, t, focus,
                            if (host != null) treeOpen else if (expandable) isExpanded else null,
                            {
                                if (host != null) toggleTree(host.agent, !treeOpen)
                                else if (project) closeOrOpen(row.path) else toggleInbox(row.path)
                            },
                            { open(row) }, { menu = row },
                            host?.let { t.text("ChannelsTree",
                                if (treeOpen) "agentTree.collapse" else "agentTree.expand", "name" to it.name) })
                        if (host != null && treeOpen) {
                            val branch = branches[host.agent]?.takeIf { it.host == host }
                                ?: TreeBranch(host).also { branches[host.agent] = it }
                            ChannelTree(session, branch, actions.version, focus)
                        }
                        if (expandable && isExpanded) Column(Modifier.padding(start = NessieSpace.s32)) {
                            if (row.settings.isNotEmpty()) MailFolders(session, row, actions.version, focus)
                            for (child in row.children) DirectoryEntry(child, pictures, t, focus, null, {}, { open(child) }, { menu = child })
                        }
                    }
                }
                if (data != null && filter.isBlank()) item("archived") {
                    ArchivedChannels(session, actions.version, "archived" in expanded, { toggleInbox("archived") },
                        actions::refresh, ::open)
                }
            }
        }
    }
    if (showRecent && recent.isNotEmpty()) {
        RecentChannelsSheet(t, recent.map { it.roomId to it.title }, { showRecent = false }) { id ->
            recent.find { it.roomId == id }?.let(::open)
        }
    }
    val row = menu ?: return
    if (data == null) return
    val options = buildList {
        if (row.unread > 0 && (row.readScope != null || row.roomId.isNotEmpty() || row.star?.type == "project")) {
            add(NessieMenuItem(t("Mark read"), NessieIconName.MarkRead) {
                actions.submit("read", failure) { session.markDirectoryRead(row); actions.refresh() }
            })
        }
        row.star?.let { star ->
            val starred = star in data.favorites
            add(NessieMenuItem(t(if (starred) "Remove from Starred" else "Add to Starred"), NessieIconName.Star) {
                actions.submitRecovering("star", { t(it.refusalKey("Could not complete this action. Try again.")) }) {
                    session.setFavorite(data, row, star, !starred)
                    actions.refresh()
                }
            })
            if (star.type == "project") {
                add(NessieMenuItem(t("New channel")) { create("channel:" + star.id) })
                add(NessieMenuItem(t("Project settings")) { session.open("/projects/${segment(star.id)}/settings") })
            }
        }
        if (row.settings.isNotEmpty()) {
            if (row.canSend) add(NessieMenuItem(t("New email")) { session.open(row.path + "/compose") })
            add(NessieMenuItem(t("Refresh mailboxes")) { actions.refresh() })
            add(NessieMenuItem(t("Mailbox settings")) { session.open(row.settings) })
            val from = mail.indexOf(row.path)
            for (step in listOf(-1, 1)) if (from >= 0 && from + step in mail.indices) {
                add(NessieMenuItem(t(if (step < 0) "Move up" else "Move down")) {
                    order = mail.toMutableList().apply { add(from + step, removeAt(from)) }
                    settings.edit().putString(orderKey, order.joinToString("|")).apply()
                })
            }
        }
    }
    NessieActions(row.title, true, { menu = null }, options)
}

/**
 * The team's picture on the bar's menu button, which opens the team picker, as the iOS bar shows it. The library's
 * bar offers a menu button there and no picture for a team (`NessieBarLeading` is closed), so the picture is drawn
 * over the button's glyph, in the bar's own scope and measurements; the button underneath still takes the tap.
 */
@Composable
private fun BoxScope.BarTeamPicture(name: String, photo: String) {
    NessieScope(NessieScopeKind.Bar) {
        Box(
            Modifier.align(Alignment.BottomStart).padding(start = NessieSpace.s4, bottom = NessieSize.borderWidth)
                .size(NessieSize.touchTarget, NessieSize.barHeight).clearAndSetSemantics { },
            contentAlignment = Alignment.Center,
        ) {
            NessieAvatar(name, image = menuPicture(photo, account = true), icon = NessieIconName.Team)
        }
    }
}

@Composable
private fun DirectoryEntry(row: DirectoryRow, pictures: TranscriptPictures, copy: PageCopy, focus: Boolean, expanded: Boolean?,
                           toggle: () -> Unit, open: () -> Unit, menu: () -> Unit, disclosure: String? = null) {
    val canAct = row.star != null || row.settings.isNotEmpty() || row.readScope != null && row.unread > 0
    // An open project says what waits on its rooms, as on the web; one with no rooms keeps its own count.
    val waiting = if (row.star?.type == "project" && expanded == true) 0 else row.unread + row.attention
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        // The row brings a margin of its own, so the arrow gives back the room it does not draw in.
        if (expanded != null) NessieIconButton(
            if (expanded) NessieIconName.ChevronDown else NessieIconName.ChevronRight,
            disclosure ?: copy(if (expanded) "Collapse %@" else "Expand %@", row.title), toggle,
            Modifier.layout { measurable, constraints ->
                val button = measurable.measure(constraints)
                layout(button.width - NessieSpace.s16.roundToPx(), button.height) { button.placeRelative(0, 0) }
            })
        val badge = waiting.takeIf { it > 0 && !focus } ?: 0
        // A shortened list keeps one line and is still named in full to assistive technology.
        val entry: @Composable (Modifier, String?) -> Unit = { at, shown ->
            NessieListRow(shown ?: row.title, at, subtitle = row.hint.ifEmpty { null },
                leading = directoryLeading(row, pictures), isEmphasized = badge > 0, onClick = open,
                accessory = NessieRowAccessory.Badge(badge).takeIf { badge > 0 },
                titleLines = if (shown == null) 2 else 1,
                accessibilityLabel = listOfNotNull(row.title, row.hint.ifEmpty { null })
                    .joinToString(", ").takeIf { shown != null })
        }
        // Only a group conversation is titled by a list of names; a project's name may hold a comma too.
        val listsNames = row.icon == NessieIconName.Team && row.roomId.isNotEmpty()
        if (!listsNames || listedNameCandidates(row.title).size == 1) {
            entry(Modifier.weight(1f), null)
        } else {
            // A list of names is shortened until it fits, as on the web (`GroupDmSidebarLabel`).
            BoxWithConstraints(Modifier.weight(1f)) {
                val picture = row.portrait != null || row.icon == NessieIconName.Person
                    || row.icon == NessieIconName.Bot
                entry(Modifier.fillMaxWidth(), fittedTitle(row.title, maxWidth, picture, badge, badge > 0))
            }
        }
        if (canAct) NessieIconButton(NessieIconName.More, copy("More") + " · " + row.title, menu)
    }
}

@Composable
private fun MailFolders(session: PageSession, row: DirectoryRow, version: Int, focus: Boolean) {
    val account = row.path.removePrefix("/channels/inbox/mail/")
    val folders = readPage(account, version) { session.get("/api/v1/comms/mail/accounts/$account/folders").rows("folders") }
    if (folders.initialLoading) NessieSpinner(label = session.copy("Loading…"))
    val rows = folders.value.orEmpty().filter { it.optBoolean("selectable") || it.text("role") == "inbox" }
    rows.ifEmpty { listOf(JSONObject().put("id", "INBOX").put("role", "inbox")) }.forEach { folder ->
        val role = folder.text("role")
        val name = if (role in setOf("inbox", "flagged", "drafts", "sent", "archive", "junk", "trash"))
            session.copy(role.replaceFirstChar(Char::uppercase)) else folder.directoryName
        NessieListRow(name, leading = NessieRowLeading.Icon(NessieIconName.Folder),
            accessory = folder.optInt("unreadCount").takeIf { !focus && it > 0 }?.let { NessieRowAccessory.Badge(it) },
            onClick = { session.open(row.path + "?folder=" + Uri.encode(folder.id)) })
    }
}

/** Star or unstar as the web's `toggleStar` does (`useAdminShell.ts`). A refusal is thrown, never hidden. */
private suspend fun PageSession.setFavorite(data: ChannelDirectory, row: DirectoryRow, target: Star, on: Boolean) {
    // A project's star is a preference and nothing else.
    if (target.type == "project") {
        ProjectStars.set(this, target.id, on, data.me)
        return
    }
    // A person, an agent or a room is a favourite; an older preference entry for it goes on unstar.
    if (!on) {
        val kept = ProjectStars.starred(data.me).filterNot { (it.text("type") == target.type && it.id == target.id) ||
            (row.roomId.isNotEmpty() && it.id == row.roomId) }
        if (kept.size < ProjectStars.starred(data.me).size) exchange("/api/auth/me/preferences", "PATCH",
            JSONObject().put("starred", JSONArray(kept)))
    }
    exchange("/api/v1/messaging/favorites/" + segment(target.type) + "/" + segment(target.id), if (on) "PUT" else "DELETE")
}

private suspend fun PageSession.markDirectoryRead(row: DirectoryRow) {
    val scope = row.readScope ?: return readRooms(listOf(row))
    val body = JSONObject().put("scope", scope)
    row.readId?.let { body.put(scope + "Id", it) }
    page("/api/v1/messaging/channels/inbox/mark-read", body)
}

private suspend fun PageSession.readRooms(rows: List<DirectoryRow>) {
    val projects = rows.mapNotNull { it.star?.takeIf { star -> star.type == "project" }?.id }
    val rooms = rows.map { it.roomId }.filter(String::isNotEmpty)
    if (projects.isEmpty() && rooms.isEmpty()) return
    val body = JSONObject()
    if (projects.isNotEmpty()) body.put("projectIds", JSONArray(projects))
    if (rooms.isNotEmpty()) body.put("channelIds", JSONArray(rooms))
    page("/api/v1/messaging/channels/unread/read", body)
}
