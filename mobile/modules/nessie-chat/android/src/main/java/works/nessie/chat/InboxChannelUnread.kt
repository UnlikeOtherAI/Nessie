package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private const val channelUnread = "/api/v1/messaging/channels/unread"

/** One channel's unread messages by thread, as the web lists them for `?channelId=`. */
@Composable
internal fun ChannelUnreadPage(session: PageSession, channelId: String) {
    val t = session.copy
    val actions = rememberActions()
    InboxLive(session, "channel-unread:$channelId", 15_000L, actions.busy != null) { actions.refresh() }
    val read = readPage(session.route, actions.version) {
        session.get("$channelUnread?channelId=" + Uri.encode(channelId)).rows("items")
    }
    val rows = read.value.orEmpty()
    fun mark(key: String, body: JSONObject) {
        actions.submit(key, t("Try again")) {
            session.post("$channelUnread/read", body)
            actions.refresh()
        }
    }
    fun room() = JSONObject().put("channelIds", JSONArray().put(channelId))
    PageList(session, t("Unread messages"), actions, read, t("Unread messages could not load"), controls = {
        if (rows.isNotEmpty()) NessieChipStrip {
            NessieChip(t("Mark all read"), isSelected = false, onClick = { mark("all", room()) })
        }
    }) {
        if (read.value != null && rows.isEmpty()) item { NessieEmptyState(t("No unread messages")) }
        items(rows, key = { it.text("href") }) { row ->
            val latest = row.obj("latestMessage")
            val href = row.text("href")
            NessieListRow(title = row.text("channelLabel"),
                subtitle = latest.preview(t).ifEmpty { t("New message") },
                meta = t.date(latest.text("createdAt")), isEmphasized = true,
                accessory = NessieRowAccessory.Badge(row.optInt("unreadCount")),
                onClick = { session.open(href) })
            // A withheld message has no thread to mark; the web offers no action on it.
            if (!latest.optBoolean("restricted")) PageButton(t("Mark read"), actions.busy == null) {
                val thread = row.text("threadId")
                mark(href, room().apply { if (thread.isNotEmpty()) put("threadId", thread) })
            }
            NessieDivider()
        }
    }
}
