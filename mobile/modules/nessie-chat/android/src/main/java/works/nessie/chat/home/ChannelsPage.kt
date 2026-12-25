package works.nessie.chat

import android.content.Context
import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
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
    val hasMailAccounts = remember(read.value) {
        read.value?.groups?.firstOrNull()?.rows?.any { it.settings.isNotEmpty() } == true
    }
    LaunchedEffect(session.route.owner, actions.version, hasMailAccounts) {
        if (!hasMailAccounts) return@LaunchedEffect
        val fresh = homeOptional { session.get("/api/v1/comms/mail/accounts/summary") }
        if (fresh != null) mailSummary = fresh
    }
    val data = remember(read.value, mailSummary) {
        val base = read.value ?: return@remember null
        val summary = mailSummary ?: return@remember base
        applyMailSummary(base, summary, t)
    }
    val pictures = remember(session, LocalGrantRevision.current) { TranscriptPictures(session) }
    val palette = LocalPagePalette.current
    val failure = t("Could not complete this action. Try again.")
    val focus = palette["focus"] == "true"
    val settings = remember { context.getSharedPreferences("channels-layout", Context.MODE_PRIVATE) }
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
    var filter by remember { mutableStateOf("") }
    var showSearch by remember { mutableStateOf(false) }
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
    // On native restoration the cached rows keep accepting selections until a live row
    // or an actionable retry has painted. Selection still requires the live directory.
    if (palette["waitForDirectory"] == "true") {
        val ready = data != null || read.failed
        LaunchedEffect(session.route.owner, ready) {
            withFrameNanos { }
            session.emit(if (ready) "ready" else "directory-mounted")
        }
    }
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
        var refresh = 0L
        while (isActive && session.active()) {
            try {
                session.events("/api/v1/messaging/events/stream", cursor).collect { event ->
                    if (event.cursor.isNotBlank()) cursor = event.cursor
                    if (event.name != "connected") {
                        val now = android.os.SystemClock.elapsedRealtime()
                        if (now < refresh) delay(refresh - now)
                        actions.refresh()
                        refresh = android.os.SystemClock.elapsedRealtime() + 1000
                    }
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
    NessieScope(NessieScopeKind.Navigation) {
        NessieScreen(scrolls = false, spacing = NessieSpace.s0, onRefresh = { actions.refresh() }, topBar = {
            NessieTopBar(data?.teamName?.ifEmpty { null } ?: palette["teamName"]?.ifBlank { null } ?: t("Channels"),
                subtitle = data?.userName, leading = NessieBarLeading.Menu { session.emit("team-picker") },
                actions = listOf(
                    NessieBarAction(NessieIconName.Search, t("Search")) { showSearch = !showSearch; filter = "" },
                    NessieBarAction(NessieIconName.Notifications, t("Alerts"), if (focus) 0 else data?.alerts ?: 0) {
                        session.open("/alerts")
                    }),
                overflow = listOf(listOfNotNull(
                    resize?.let { NessieMenuItem(t("Resize sidebar")) { resizing = !resizing } },
                    if (recent.isEmpty()) null else NessieMenuItem(t("Recent channels"), NessieIconName.History) {
                        showRecent = true
                    },
                    NessieMenuItem(t("Account"), NessieIconName.Person) { session.emit("account") },
                    NessieMenuItem(t("Switch team"), NessieIconName.Team) { session.emit("team-picker") },
                    NessieMenuItem(t("Focus mode"), isSelected = focus) { session.emit("focus") },
                    NessieMenuItem(t("Open in web")) { session.emit("present-web") }),
                    listOfNotNull("New message" to "message", "New channel" to "channel",
                        if (data?.guest == false) "New project" to "project" else null, "New ticket" to "ticket").map { (title, id) ->
                        NessieMenuItem(t(title)) { create(id) }
                    }))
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
                for ((index, group) in groups.withIndex()) {
                    val key = "group-$index-" + (group.create ?: "starred")
                    val isOpen = key !in collapsed || filter.isNotBlank()
                    val displayed = if (filter.isBlank()) group.rows else group.rows
                        .flatMap { listOf(it) + it.children }.filter { it.title.contains(filter.trim(), true) }
                    if (filter.isNotBlank() && displayed.isEmpty()) continue
                    item(key) {
                        NessieSectionHeader(group.title, count = group.rows.sumOf { it.unread }.takeIf { !focus && it > 0 },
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
                        DirectoryEntry(row, pictures, t, focus, if (expandable) isExpanded else null,
                            { if (project) closeOrOpen(row.path) else toggleInbox(row.path) },
                            { open(row) }, { menu = row })
                        if (expandable && isExpanded) Column(Modifier.padding(start = NessieSpace.s16)) {
                            if (row.settings.isNotEmpty()) MailFolders(session, row, actions.version, focus)
                            for (child in row.children) DirectoryEntry(child, pictures, t, focus, null, {}, { open(child) }, { menu = child })
                        }
                    }
                }
            }
        }
    }
    if (showRecent && recent.isNotEmpty()) {
        NessieActions(t("Recent channels"), true, { showRecent = false }, recent.map { channel ->
            NessieMenuItem(channel.title, NessieIconName.Channel) { showRecent = false; open(channel) }
        })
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
                actions.submit("star", failure) { session.setFavorite(data, row, star, !starred); actions.refresh() }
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

@Composable
private fun DirectoryEntry(row: DirectoryRow, pictures: TranscriptPictures, copy: PageCopy, focus: Boolean, expanded: Boolean?,
                           toggle: () -> Unit, open: () -> Unit, menu: () -> Unit) {
    val canAct = row.star != null || row.settings.isNotEmpty() || row.readScope != null && row.unread > 0
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        if (expanded != null) NessieIconButton(
            if (expanded) NessieIconName.ChevronDown else NessieIconName.ChevronRight,
            copy(if (expanded) "Collapse %@" else "Expand %@", row.title), toggle)
        NessieListRow(row.title, Modifier.weight(1f), subtitle = row.hint.ifEmpty { null },
            leading = directoryLeading(row, pictures),
            isEmphasized = row.unread > 0 && !focus, onClick = open,
            accessory = row.unread.takeIf { it > 0 && !focus }?.let { NessieRowAccessory.Badge(it) })
        if (canAct) NessieIconButton(NessieIconName.More, copy("More") + " · " + row.title, menu)
    }
}

@Composable
private fun MailFolders(session: PageSession, row: DirectoryRow, version: Int, focus: Boolean) {
    val account = row.path.removePrefix("/channels/inbox/mail/")
    val folders = readPage(account, version) { session.get("/api/v1/comms/mail/accounts/$account/folders").rows("folders") }
    if (folders.loading) NessieSpinner(label = session.copy("Loading…"))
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

private suspend fun PageSession.setFavorite(data: ChannelDirectory, row: DirectoryRow, target: Star, on: Boolean) {
    if (!on) {
        val kept = data.preferences.filterNot { (it.text("type") == target.type && it.id == target.id) ||
            (row.roomId.isNotEmpty() && it.id == row.roomId) }
        if (kept.size < data.preferences.size) exchange("/api/auth/me/preferences", "PATCH",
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
