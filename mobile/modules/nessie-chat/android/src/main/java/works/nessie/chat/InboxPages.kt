package works.nessie.chat

import android.content.Context
import android.net.Uri
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private const val alerts = "/api/v1/messaging/alerts"
private const val inbox = "/api/v1/messaging/channels/inbox"

/** Only rows beyond the refreshed boundary can still belong to the loaded tail. */
internal fun Feed.withLatestAlerts(latest: Feed, paged: Boolean): Feed {
    if (!paged || latest.next == null) return latest
    val boundary = latest.items.lastOrNull()?.id ?: return latest
    val index = items.indexOfFirst { it.id == boundary }
    // Without an overlap, continuing at the old cursor would skip the intervening page.
    if (index < 0 || index == items.lastIndex) return latest
    return copy(items = (latest.items + items.drop(index + 1)).distinctBy { it.id }, count = latest.count)
}

@Composable
internal fun AlertsPage(session: PageSession) {
    val t = session.copy
    val actions = rememberActions()
    var unread by remember { mutableStateOf(session.uri.getQueryParameter("unread") in setOf("1", "true")) }
    suspend fun load(cursor: String?): Feed = coroutineScope {
        val summary = async {
            try { session.get("$alerts/summary").optInt("unreadCount") }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { null }
        }
        val path = "$alerts?includeTotal=true&limit=25" + if (unread) "&unread=true" else ""
        val result = session.page(path + (cursor?.let { "&cursor=" + Uri.encode(it) } ?: ""))
        val meta = result.obj("meta")
        Feed(result.rows("data"), meta.text("nextCursor").takeIf { it.isNotEmpty() && meta.optBoolean("hasMore") },
            summary.await() ?: -1)
    }
    val (read, state) = pagedFeed(unread, actions) { load(it) }
    var live by remember(state) { mutableIntStateOf(0) }
    var newest by remember(state) { mutableStateOf<Feed?>(null) }
    InboxLive(session, "alerts:$unread", 15_000L, actions.busy != null || read.loading) { live++ }
    LaunchedEffect(live, state) {
        if (live == 0) return@LaunchedEffect
        try {
            val cursor = state.cursor
            val fresh = load(null)
            if (cursor != state.cursor) return@LaunchedEffect
            newest = (newest ?: state.page).withLatestAlerts(fresh, cursor != null)
            if (fresh.next == null) state.cursor = null
        }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { }
    }
    val feed = newest ?: state.page
    val rows = feed.items
    val unreadCount = feed.count
    val reminder = billingReminder(session)
    // The reminder says these already, and with what to do about them.
    val shown = rows.filterNot {
        it.text("kind") == "billing_attention" && reminder?.covers.orEmpty().contains(it.text("billingAttention"))
    }
    val markFailed = t("Could not mark alerts as read. Try again.")
    PageList(session, t("Alerts"), actions, read, t("Alerts could not be loaded."), controls = {
        NessieChipStrip {
            NessieChip(if (unread) t("Show all") else if (unreadCount > 0) t("Unread only (%lld)", unreadCount)
                else t("Unread only"), isSelected = unread, onClick = { unread = !unread })
            val unreadShown = unreadCount > 0 || rows.any { it.isNull("readAt") }
            if (unreadShown) NessieChip(t("Mark all read"), isSelected = false, onClick = {
                actions.submit("all", markFailed) {
                    session.post("$alerts/read", JSONObject().put("all", true))
                    actions.refresh()
                }
            })
        }
    }) {
        if (reminder != null) item(key = "billing-reminder") { BillingReminder(session, reminder) }
        if (read.value != null && shown.isEmpty() && reminder == null) item { NessieEmptyState(t("All caught up")) }
        items(shown, key = { it.id }) { alert ->
            val new = alert.isNull("readAt")
            val target = alertDestination(alert)
            NessieListRow(title = alertTitle(alert, t), titleLines = Int.MAX_VALUE, meta = t.date(alert.text("createdAt")),
                isEmphasized = new, onClick = if (!new && target == null) null else ({
                    if (new) actions.submit(alert.id, markFailed) {
                        session.post("$alerts/read", JSONObject().put("ids", JSONArray().put(alert.id)))
                        actions.refresh()
                    }
                    target?.let(session::open)
                }))
            val invitation = alert.obj("metadata")
            val invite = segment(invitation.text("inviteId"))
            if (alert.text("kind") == "team_invitation" && invite.isNotEmpty() &&
                invitation.text("teamId").isNotBlank() && invitation.text("organizationId").isNotBlank()) {
                PageButton(t(if (actions.busy == invite) "Accepting…" else "Accept"), actions.busy == null) {
                    actions.submit(invite, t("Could not accept this invitation. Try again.")) {
                        val joined = session.post("/api/v1/identity/team/invitations/$invite/accept",
                            JSONObject().put("teamId", invitation.text("teamId"))
                                .put("organizationId", invitation.text("organizationId")))
                        actions.refresh()
                        // The address an accepted invitation has everywhere: the app opens the team.
                        session.open("/login?uoa_invite_org=${segment(joined.text("organizationId"))}" +
                            "&uoa_invite_team=${segment(joined.text("teamId"))}")
                    }
                }
            }
            NessieDivider()
        }
        feed.next?.let { next -> item {
            PageButton(t("Load more"), !read.loading) {
                // Append to what is visible, including any earlier live refreshes.
                state.page = feed
                newest = null
                state.cursor = next
            }
        } }
    }
}

internal fun JSONObject.preview(t: PageCopy) = when {
    optBoolean("restricted") -> t("Restricted message")
    optBoolean("deleted") -> t("Message deleted")
    else -> text("content")
}

@Composable
internal fun ThreadsPage(session: PageSession) {
    val t = session.copy
    val actions = rememberActions()
    var research by remember(session.route.owner) { mutableStateOf(session.uri.getQueryParameter("research") != null) }
    if (research) ConversationResearch(session, null, "", { research = false }, actions)
    // Kept on this device, as on the web (`thread-inbox-filter.ts`).
    val context = LocalContext.current
    val kept = remember { context.getSharedPreferences("nessie-threads", Context.MODE_PRIVATE) }
    var unread by remember { mutableStateOf(kept.getBoolean("threads.unreadOnly", false)) }
    suspend fun load(cursor: String?): Feed {
        val url = Uri.parse("$inbox/threads").buildUpon()
        if (unread) url.appendQueryParameter("unread", "true")
        if (cursor != null) url.appendQueryParameter("cursor", cursor)
        val value = session.get(url.toString())
        return Feed(value.rows("items"),
            value.text("nextCursor").takeIf { it.isNotEmpty() && value.optBoolean("hasMore") },
            value.optInt("unreadTotal"))
    }
    val (read, state) = pagedFeed(unread, actions) { load(it) }
    // The first page is read again on a change; reloading the whole feed would drop every card's reply box.
    var newest by remember(unread, actions.version) { mutableStateOf<Feed?>(null) }
    var live by remember { mutableIntStateOf(0) }
    InboxLive(session, "inbox-threads:$unread", 15_000L, actions.busy != null) { live++ }
    LaunchedEffect(live, unread, actions.version) {
        if (live == 0) return@LaunchedEffect
        try { newest = load(null) }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { }
    }
    val feed = state.page
    val rows = newest?.let { fresh ->
        if (state.cursor == null) fresh.items else (fresh.items + feed.items).distinctBy { it.text("rootMessageId") }
    } ?: feed.items
    val unreadTotal = newest?.count ?: feed.count
    val directory = rememberThreadInboxDirectory(session, actions.version)
    PageList(session, t("Threads"), actions, read, t("Unread messages could not load"), controls = {
        NessieChipStrip {
            NessieChip(t("Only unread replies"), isSelected = unread, onClick = {
                unread = !unread
                kept.edit().putBoolean("threads.unreadOnly", unread).apply()
            })
            if (unreadTotal > 0) NessieChip(t("Mark all read"), isSelected = false, onClick = {
                actions.submit("all", t("Try again")) {
                    session.post("$inbox/mark-read", JSONObject().put("scope", "threads"))
                    actions.refresh()
                }
            })
        }
    }) {
        if (read.value != null && rows.isEmpty()) item {
            NessieEmptyState(t(if (unread) "No unread threads" else "No thread activity yet"))
        }
        items(rows, key = { it.text("rootMessageId") }) { row ->
            val rootId = row.text("rootMessageId")
            ConversationInboxCard(session, row, directory, actions.busy == null, actions.busy == rootId) {
                actions.submit(rootId, t("Try again")) {
                    val body = JSONObject().put("rootMessageId", rootId)
                    val latest = row.obj("latestReply").id
                    if (latest.isNotEmpty()) body.put("lastReadMessageId", latest)
                    session.post("/api/v1/messaging/threads/${segment(row.text("threadId"))}/read", body)
                    actions.refresh()
                }
            }
        }
        feed.next?.let { next -> item { PageButton(t("Load more"), !read.loading) { state.cursor = next } } }
    }
}

private data class Queue(val name: String, val rows: List<JSONObject>, val mark: JSONObject)

internal fun nextUnreadQueue(data: JSONObject, projectId: String?, filter: String): String? {
    if (projectId != null) {
        val next = data.rows("projects").firstOrNull {
            it.text("projectId") != projectId && it.text("projectId").isNotEmpty() && it.optInt("unreadCount") > 0
        }
        if (next != null) return "/channels/inbox/projects/" + segment(next.text("projectId"))
    }
    if (filter != "direct" && data.optInt("directUnreadTotal") > 0) return "/channels/inbox/direct"
    if (filter != "shared" && data.optInt("sharedUnreadTotal") > 0) return "/channels/inbox/shared"
    return null
}

@Composable
internal fun UnreadPage(session: PageSession) {
    val t = session.copy
    val actions = rememberActions()
    val projectId = session.uri.pathSegments.takeIf { it.getOrNull(2) == "projects" }?.getOrNull(3)
    val channelId = session.uri.getQueryParameter("channelId")?.takeIf { it.isNotBlank() }
    if (channelId != null) {
        ChannelUnreadPage(session, channelId)
        return
    }
    var filter by remember {
        mutableStateOf(when (val section = session.uri.lastPathSegment.orEmpty()) {
            "direct", "shared" -> section
            else -> if (projectId != null) "projects" else session.uri.getQueryParameter("section") ?: "all"
        })
    }
    InboxLive(session, "inbox-unread", 15_000L, actions.busy != null) { actions.refresh() }
    val read = readPage(session.route, actions.version) { session.get("$inbox/unread") }
    val groups = buildList {
        val data = read.value ?: return@buildList
        if (filter == "projects" || filter == "all") data.rows("projects").forEach { project ->
            val id = project.text("projectId")
            if (projectId == null || projectId == id) add(Queue(project.text("name"), project.rows("channels"),
                JSONObject().put("scope", "project").put("projectId", id)))
        }
        if (filter == "all" || filter == "direct") add(Queue(t("Direct messages"), data.rows("direct"),
            JSONObject().put("scope", "direct")))
        if (filter == "all" || filter == "shared") add(Queue(t("Shared channels"), data.rows("shared"),
            JSONObject().put("scope", "shared")))
    }.mapNotNull { group ->
        val visible = group.rows.filter { it.optInt("unreadCount") > 0 && it.text("channelId").isNotEmpty() }
        if (visible.isEmpty()) null else group.copy(rows = visible)
    }
    fun mark(body: JSONObject) {
        actions.submit(body.toString(), t("Try again")) {
            session.post("$inbox/mark-read", body)
            actions.refresh()
        }
    }
    PageList(session, t("Unread messages"), actions, read, t("Unread messages could not load"), controls = {
        if (projectId == null) NessieChipStrip {
            listOf("all" to "All", "projects" to "Projects", "direct" to "Direct", "shared" to "Shared")
                .forEach { (key, label) -> NessieChip(t(label), isSelected = filter == key, onClick = { filter = key }) }
        }
    }) {
        if (read.value != null && groups.isEmpty()) item {
            NessieEmptyState(t("No unread messages")) {
                nextUnreadQueue(read.value, projectId, filter)?.let { next ->
                    PageButton(t("Next unread")) { session.open(next) }
                }
            }
        }
        groups.forEach { group ->
            item {
                PageNote(group.name)
                PageButton(t("Mark all read"), actions.busy == null) { mark(group.mark) }
            }
            items(group.rows) { channel ->
                val id = channel.text("channelId")
                val path = channel.text("href").takeIf { it.startsWith("/channels/${segment(id)}") }
                    ?: "/channels/${segment(id)}"
                NessieListRow(title = channel.text("label"), subtitle = channel.text("preview"),
                    meta = t.date(channel.text("lastMessageAt")), isEmphasized = true,
                    accessory = NessieRowAccessory.Badge(channel.optInt("unreadCount")), onClick = { session.open(path) })
                PageButton(t("Mark read"), actions.busy == null) {
                    mark(JSONObject().put("scope", "channel").put("channelId", id))
                }
                NessieDivider()
            }
        }
    }
}
