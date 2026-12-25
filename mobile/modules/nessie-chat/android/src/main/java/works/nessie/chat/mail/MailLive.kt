package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import org.json.JSONObject

/** What an event of the person's stream means for the mail on screen. */
internal enum class MailNews { None, Mailboxes, Mail }

/** An event about another mailbox changes its count or its state only, as on the web. */
internal fun mailNews(event: PageEvent, open: AndroidMailAccount?): MailNews {
    if (event.name == "realtime.gap") return MailNews.Mail
    if (event.name !in setOf("mail.changed", "mail.account.updated", "mail.send.settled")) return MailNews.None
    val about = mailEventAccount(event) ?: return MailNews.None
    return if (open == null || about == open) MailNews.Mail else MailNews.Mailboxes
}

private fun mailEventAccount(event: PageEvent): AndroidMailAccount? {
    val change = runCatching { JSONObject(event.data) }.getOrNull() ?: return null
    return AndroidMailAccount(change.text("source"), change.text("accountId"))
        .takeIf { it.source.isNotEmpty() && it.id.isNotEmpty() }
}

/** The mailbox the person may no longer open. */
internal fun mailAccessEnded(event: PageEvent): AndroidMailAccount? {
    val change = runCatching { JSONObject(event.data) }.getOrNull()
    val ended = event.name == "mail.changed" && change?.optBoolean("accessEnded") == true
    return if (ended) mailEventAccount(event) else null
}

/**
 * Keeps the open mail current. A burst of events is one read, never in the middle of an action, and a stream
 * that comes back reads everything once: a replay cannot stand in for what was missed.
 */
@Composable
internal fun FollowMail(
    session: PageSession, account: AndroidMailAccount?, actions: PageActions, onMailboxes: () -> Unit,
    onEnded: suspend (AndroidMailAccount) -> Unit,
) {
    val current by rememberUpdatedState(session)
    val mailboxes by rememberUpdatedState(onMailboxes)
    val ended by rememberUpdatedState(onEnded)
    LaunchedEffect(session.route.owner, LocalGrantRevision.current, account, actions) {
        val asked = Channel<Unit>(Channel.CONFLATED)
        var mail = false
        launch {
            for (ignored in asked) {
                delay(400)
                snapshotFlow { actions.busy }.first { it == null }
                val everything = mail
                mail = false
                if (everything) actions.refresh() else mailboxes()
            }
        }
        var cursor = ""
        var connected = false
        var pause = 1_500L
        while (current.active()) {
            try {
                current.events("/api/v1/messaging/events/stream", cursor).collect { event ->
                    if (event.cursor.isNotEmpty()) cursor = event.cursor
                    if (event.name != "connected") pause = 1_500L
                    val news = when {
                        event.name != "connected" -> mailNews(event, account)
                        connected -> MailNews.Mail
                        else -> MailNews.None.also { connected = true }
                    }
                    mailAccessEnded(event)?.let { ended(it) }
                    if (news == MailNews.Mail) mail = true
                    if (news != MailNews.None) asked.trySend(Unit)
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // Reading by hand still works while the stream is away.
            }
            delay(pause)
            pause = (pause * 2).coerceAtMost(15_000)
        }
    }
}
