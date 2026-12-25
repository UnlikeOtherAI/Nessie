package works.nessie.chat

import android.text.Html
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.text.DateFormat

internal fun cardShowsEmails(doorway: JSONObject): Boolean =
    doorway.text("mode") == "thread" || (doorway.optJSONArray("threadIds")?.length() ?: 0) > 0

/**
 * The email a message points at, as the web's `EmailChatCard`: each conversation by sender and subject, its
 * latest message opened in place, and a way to the whole of it. The mailbox still decides who may read it,
 * so a refused read shows no mail.
 */
@Composable
internal fun CardEmail(session: PageSession, doorway: JSONObject) {
    val threads = if (doorway.text("mode") == "thread") listOf(doorway.text("threadId"))
        else doorway.cardStrings("threadIds")
    NessieCard {
        if (threads.size > 1) NessieCardHeader(session.copy("Selected mail conversations"))
        threads.filter { it.isNotEmpty() }.forEach { CardEmailRow(session, doorway, it) }
    }
}

private fun emailDay(copy: PageCopy, raw: String): String? =
    parseTime(raw)?.let { DateFormat.getDateInstance(DateFormat.MEDIUM, copy.locale).format(it) }

@Composable
private fun CardEmailRow(session: PageSession, doorway: JSONObject, thread: String) {
    val copy = session.copy
    val actions = rememberActions()
    var expanded by remember(thread) { mutableStateOf(false) }
    val account = "${segment(doorway.text("source"))}/${segment(doorway.text("accountId"))}"
    val folder = doorway.text("folder").let { if (it.isEmpty()) "" else "?folder=${segment(it)}" }
    val read = readPageWithPolicy("${session.route.owner}|$account|$thread", actions.version,
        clearOnAccessLoss = true) {
        session.get("/api/v1/comms/mail/accounts/$account/threads/${segment(thread)}$folder")
            .rows("messages").lastOrNull()
    }
    // A failed read hides mail shown before it, as access may be gone.
    val message = read.value.takeUnless { read.failed }
    when {
        message != null -> {
            val from = message.text("from").ifEmpty { copy("Unknown sender") }
            val subject = message.text("subject").ifEmpty { copy("(No subject)") }
            NessieListRow(from, subtitle = subject, meta = emailDay(copy, message.text("receivedAt")),
                onClick = { expanded = !expanded })
            if (expanded) {
                val body = message.text("body")
                NessieText(
                    if (message.text("bodyFormat") != "html") body
                    else Html.fromHtml(mailBodyMarkup(body), Html.FROM_HTML_MODE_COMPACT).toString().trim(),
                )
                NessieLink(copy("Show whole email"), {
                    session.open("/channels/inbox/mail/$account/threads/${segment(thread)}$folder")
                })
            }
        }
        read.loading -> NessieSpinner(label = copy("Loading email…"))
        else -> {
            NessieText(copy("This email is no longer available to you. Check mailbox settings."))
            NessieLink(copy("Try again"), actions::refresh)
        }
    }
}
