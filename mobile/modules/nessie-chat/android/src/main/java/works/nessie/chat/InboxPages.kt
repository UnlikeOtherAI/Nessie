package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private const val alerts = "/api/v1/messaging/alerts"
private const val inbox = "/api/v1/messaging/channels/inbox"

@Composable
internal fun AlertsPage(session: PageSession) {
    val t = session.copy
    val actions = rememberActions()
    var unread by remember { mutableStateOf(session.uri.getQueryParameter("unread") in setOf("1", "true")) }
    val (read, state) = pagedFeed(unread, actions) { cursor ->
        coroutineScope {
            val summary = async {
                try { session.get("$alerts/summary").optInt("unreadCount") }
                catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { null }
            }
            val path = "$alerts?includeTotal=true&limit=25" + if (unread) "&unread=true" else ""
            val result = session.page(path + (cursor?.let { "&cursor=" + Uri.encode(it) } ?: ""))
            val meta = result.obj("meta")
            val items = result.rows("data")
            Feed(items, meta.text("nextCursor").takeIf { it.isNotEmpty() && meta.optBoolean("hasMore") },
                summary.await() ?: -1)
        }
    }
    val feed = state.page
    val markFailed = t("Could not mark alerts as read. Try again.")
    PageList(session, t("Alerts"), actions, read, t("Alerts could not be loaded."), controls = {
        NessieChipStrip {
            NessieChip(if (unread) t("Show all") else if (feed.count > 0) t("Unread only (%lld)", feed.count)
                else t("Unread only"), isSelected = unread, onClick = { unread = !unread })
            if (feed.count > 0 || feed.items.any { it.isNull("readAt") }) NessieChip(t("Mark all read"), isSelected = false, onClick = {
                actions.submit("all", markFailed) {
                    session.post("$alerts/read", JSONObject().put("all", true))
                    actions.refresh()
                }
            })
        }
    }) {
        if (read.value != null && feed.items.isEmpty()) item { NessieEmptyState(t("All caught up")) }
        items(feed.items, key = { it.id }) { alert ->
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
                        session.post("/api/v1/identity/team/invitations/$invite/accept",
                            JSONObject().put("teamId", invitation.text("teamId"))
                                .put("organizationId", invitation.text("organizationId")))
                        session.emit("membership-changed")
                        actions.refresh()
                    }
                }
            }
            NessieDivider()
        }
        feed.next?.let { next -> item { PageButton(t("Load more"), !read.loading) { state.cursor = next } } }
    }
}

private fun JSONObject.preview(t: PageCopy) = when {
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
    var unread by remember { mutableStateOf(false) }
    val (read, state) = pagedFeed(unread, actions) { cursor ->
        val url = Uri.parse("$inbox/threads").buildUpon()
        if (unread) url.appendQueryParameter("unread", "true")
        if (cursor != null) url.appendQueryParameter("cursor", cursor)
        val value = session.get(url.toString())
        Feed(value.rows("items"), value.text("nextCursor").takeIf { it.isNotEmpty() && value.optBoolean("hasMore") },
            value.optInt("unreadTotal"))
    }
    val feed = state.page
    PageList(session, t("Threads"), actions, read, t("Unread messages could not load"), controls = {
        NessieChipStrip {
            NessieChip(t("Only unread replies"), isSelected = unread, onClick = { unread = !unread })
            if (feed.count > 0) NessieChip(t("Mark all read"), isSelected = false, onClick = {
                actions.submit("all", t("Try again")) {
                    session.post("$inbox/mark-read", JSONObject().put("scope", "threads"))
                    actions.refresh()
                }
            })
        }
    }) {
        if (read.value != null && feed.items.isEmpty()) item {
            NessieEmptyState(t(if (unread) "No unread threads" else "No thread activity yet"))
        }
        items(feed.items) { row ->
            val latest = row.obj("latestReply")
            val root = row.obj("root")
            val thread = segment(row.text("threadId"))
            val rootId = segment(row.text("rootMessageId"))
            val channel = segment(row.text("channelId"))
            val title = row.text("threadTitle")
            val target = "/channels/$channel/threads/$thread" +
                if (title.isEmpty() && rootId.isNotEmpty()) "/replies/$rootId" else ""
            val new = row.optBoolean("unread")
            fun mark() {
                actions.submit(rootId, t("Try again")) {
                    val body = JSONObject().put("rootMessageId", row.text("rootMessageId"))
                    if (latest.id.isNotEmpty()) body.put("lastReadMessageId", latest.id)
                    session.post("/api/v1/messaging/threads/$thread/read", body)
                    actions.refresh()
                }
            }
            NessieListRow(title = title.ifEmpty { row.text("channelLabel") },
                subtitle = latest.preview(t).ifEmpty { root.preview(t) },
                meta = t.date(latest.text("createdAt").ifEmpty { root.text("createdAt") }),
                isEmphasized = new, onClick = { session.open(target) })
            if (new && rootId.isNotEmpty()) PageButton(t("Mark read"), actions.busy == null) { mark() }
            NessieDivider()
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
    var filter by remember {
        mutableStateOf(when (val section = session.uri.lastPathSegment.orEmpty()) {
            "direct", "shared" -> section
            else -> if (projectId != null) "projects" else session.uri.getQueryParameter("section") ?: "all"
        })
    }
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
        val visible = group.rows.filter {
            it.optInt("unreadCount") > 0 && it.text("channelId").isNotEmpty() &&
                (channelId == null || it.text("channelId") == channelId)
        }
        if (visible.isEmpty()) null else group.copy(rows = visible)
    }
    fun mark(body: JSONObject) {
        actions.submit(body.toString(), t("Try again")) {
            session.post("$inbox/mark-read", body)
            actions.refresh()
        }
    }
    PageList(session, t("Unread messages"), actions, read, t("Unread messages could not load"), controls = {
        if (projectId == null && channelId == null) NessieChipStrip {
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
                if (channelId == null) PageButton(t("Mark all read"), actions.busy == null) { mark(group.mark) }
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
