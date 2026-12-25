package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject

/** Where it arrived, whether the customer is around, how long they have waited, and the link to share. */
@Composable
internal fun InboxReaderFacts(session: PageSession, conversation: JSONObject, messages: List<JSONObject>) {
    val endpoints = readPage(CLIENT_ENDPOINTS, 0) { session.get(CLIENT_ENDPOINTS).rows("endpoints") }
    val channel = endpoints.value.orEmpty().firstOrNull { it.id == conversation.text("endpointId") }
        ?.text("label").orEmpty()
    val latest = conversation.obj("latestMessage")
    val seen = messages.filter { it.text("kind") == "inbound" }.map { it.text("occurredAt") } +
        conversation.obj("contact").text("lastSeenAt") +
        (if (latest.text("kind") == "inbound") latest.text("occurredAt") else "")
    val active = session.recordSince(seen.filter(String::isNotEmpty).maxOrNull().orEmpty())
    val wait = session.inboxWait(conversation.text("oldestNeedsReplyAt"))
    PageNote(listOf(
        session.inbox("reader.via", "provider" to session.inbox("providers." + conversation.text("provider")),
            "channel" to channel.ifEmpty { session.inbox("queue.accountUnavailable") }),
        if (active.isEmpty()) "" else session.inbox("reader.lastActive", "time" to active),
        if (wait.isEmpty()) "" else session.inbox("reader.waitingFor", "wait" to wait),
    ).filter(String::isNotEmpty).joinToString(" · "))
    val context = LocalContext.current
    var copied by remember(conversation.id) { mutableStateOf(false) }
    val link = session.route.adminOrigin.trimEnd('/') + "/comms/conversations/" + segment(conversation.id)
    PageButton(session.inbox(if (copied) "reader.linkCopied" else "reader.copyLink")) {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText(session.inbox("reader.copyLink"), link))
        copied = true
    }
}
