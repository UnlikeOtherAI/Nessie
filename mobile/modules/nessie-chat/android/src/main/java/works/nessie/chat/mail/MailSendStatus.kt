package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

internal const val GMAIL_DRAFTS_URL = "https://mail.google.com/mail/u/0/#drafts"

/** A mailbox may return an action with a failure, even though SMTP has already begun. */
internal fun smtpReceiptId(source: String, code: String?, raw: String?): String? {
    if (source != "mailbox" || code != "DELIVERY_UNKNOWN") return null
    // An unidentifiable outcome still blocks resending, but can't be polled.
    return raw?.takeIf { id ->
        runCatching { java.util.UUID.fromString(id).toString().equals(id, ignoreCase = true) }.getOrDefault(false)
    }.orEmpty()
}

@Composable
internal fun MailSendStatus(
    session: PageSession, account: AndroidMailAccount, actions: PageActions,
    action: String, initial: String, deadline: Long,
    release: suspend () -> Unit, finish: suspend (Boolean) -> Unit,
) {
    var status by remember(action) { mutableStateOf(initial) }
    var undoUntil by remember(action) { mutableLongStateOf(deadline) }
    // A reconnect invalidates the mailbox directory, not an already checked
    // send action. Only the explicit control should recheck a terminal result.
    var checkVersion by remember(action) { mutableIntStateOf(0) }
    var checkFailed by remember(action) { mutableStateOf(false) }
    fun checkAgain() { checkVersion++ }
    when (status) {
        "delivery_unknown", "update_unknown" -> {
            val update = status == "update_unknown"
            PageNote(session.mail(if (update) "compose.updateUnconfirmed" else "compose.deliveryUnconfirmed"))
            if (update && account.source == "gmail") {
                CardLink(session, session.mail("compose.openGmailDraft"), GMAIL_DRAFTS_URL)
            }
            if (checkFailed) NessieErrorState(session.copy("mail.verifyDraftFailed"),
                layout = NessieStateLayout.Inline, onRetry = ::checkAgain)
            else if (action.isNotEmpty()) PageButton(session.copy("Refresh"), actions.busy == null) { checkAgain() }
            PageButton(session.mail(if (update) "mail.newEmail" else "compose.checkedSent"), actions.busy == null) {
                actions.submit("acknowledge", session.copy("mail.saveDraftFailed")) { finish(true) }
            }
        }
        "discarded" -> {
            PageNote(session.mail("mail.draftGone"))
            PageButton(session.mail("mail.newEmail"), actions.busy == null) {
                actions.submit("new", session.copy("mail.saveDraftFailed")) { finish(true) }
            }
        }
        "failed" -> NessieErrorState(session.copy("Delivery failed"), layout = NessieStateLayout.Inline,
            onRetry = ::checkAgain)
        "checking" -> NessieErrorState(session.mail("compose.deliveryCheck"), onRetry = ::checkAgain)
        else -> PageNote(session.mail("compose.queued"))
    }
    if (action.isEmpty() || status == "discarded") return
    LaunchedEffect(action, checkVersion, LocalGrantRevision.current) {
        checkFailed = false
        try {
            while (true) {
                val result = session.readMailSendAction(account, action)
                undoUntil = parseTime(result.text("sendAfter"))?.time ?: 0L
                status = result.text("state")
                when (status) {
                    "sent" -> { finish(false); break }
                    "cancelled", "draft", "undone" -> { release(); break }
                    "ready" -> {
                        if (account.source != "mailbox") { status = "checking"; break }
                        release()
                        break
                    }
                    "failed", "discarded", "delivery_unknown", "update_unknown" -> break
                    "sending", "dispatching", "held", "updating" -> delay(2_000)
                    else -> { status = "checking"; break }
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            if (status !in setOf("delivery_unknown", "update_unknown")) status = "checking"
            else checkFailed = true
        }
    }
    if (status in setOf("held", "sending") && undoUntil > System.currentTimeMillis()) {
        PageButton(session.mail("compose.undoSend"), actions.busy == null) {
            actions.submit("undo", session.mail("compose.undoFailed")) {
                session.post("$MAIL_API/send-actions/" + segment(action) + "/undo", JSONObject())
                release()
            }
        }
    }
}
