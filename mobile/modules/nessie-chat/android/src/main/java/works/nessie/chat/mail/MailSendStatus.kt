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

/** What a server's word for a send means to the person. A send that broke off may have reached the recipient:
 * it is unconfirmed, never "failed", because "failed" invites sending the same email twice. */
internal fun mailSendState(state: String): String = when (state) {
    "failed" -> "delivery_unknown"
    "undone" -> "cancelled"
    else -> state
}

internal val unfinishedSends = setOf("held", "sending", "dispatching", "updating")
internal val unconfirmedSends = setOf("delivery_unknown", "update_unknown")

internal fun mailSendSentence(status: String, waits: Boolean): String = when (status) {
    "held" -> "compose.queued"
    "sending" -> if (waits) "compose.queued" else "compose.checking"
    "dispatching" -> "compose.delivering"
    "updating" -> "compose.restoring"
    "sent" -> "compose.sent"
    "discarded" -> "mail.draftGone"
    "update_unknown" -> "compose.updateUnconfirmed"
    "delivery_unknown" -> "compose.deliveryUnconfirmed"
    else -> "compose.deliveryCheck"
}

/** Stands where the composer was once an email is on its way. [release] puts the text back, and says whether the
 * provider's draft is still there to write on, and why a mail server did not take the email. [finish] says whether the person asked for a new email. */
@Composable
internal fun MailSendStatus(
    session: PageSession, account: AndroidMailAccount, actions: PageActions,
    action: String, initial: String, deadline: Long,
    release: suspend (kept: Boolean, why: String) -> Unit, finish: suspend (Boolean) -> Unit,
) {
    val opened = mailSendState(initial)
    var status by remember(action) { mutableStateOf(opened) }
    var undoUntil by remember(action) { mutableLongStateOf(deadline) }
    // A reconnect invalidates the mailbox directory, not an already checked
    // send action. Only the explicit control should recheck a terminal result.
    var checkVersion by remember(action) { mutableIntStateOf(0) }
    var checkFailed by remember(action) { mutableStateOf(false) }
    var now by remember(action) { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(undoUntil) {
        while (undoUntil > now) {
            delay(500)
            now = System.currentTimeMillis()
        }
    }
    val waits = status in setOf("held", "sending") && undoUntil > now
    val next = when (status) {
        "delivery_unknown" -> "compose.checkedSent"
        "update_unknown" -> if (account.source == "gmail") "compose.checkedGmail" else "compose.checkedSent"
        "sent", "discarded" -> "mail.newEmail"
        else -> null
    }
    NessiePageMargin {
        NessieNotice(session.mail(mailSendSentence(status, waits)),
            tone = if (status in unconfirmedSends || status == "discarded") NessieTone.Warning else NessieTone.Info)
    }
    if (status == "update_unknown" && account.source == "gmail") {
        CardLink(session, session.mail("compose.openGmailDraft"), GMAIL_DRAFTS_URL)
    }
    if (waits) {
        PageNote(session.mail("compose.sendingCountdown", (undoUntil - now + 999) / 1_000))
        PageButton(session.mail("compose.undoSend"), actions.busy == null) {
            actions.submitRecovering("undo", { error ->
                checkVersion++
                val late = (error as? PageFailure)?.code == "HTTP_409" || error.mailCode == "ALREADY_SENT"
                session.mail(if (late) "compose.alreadySent" else "compose.undoFailed")
            }) {
                session.post("$MAIL_API/send-actions/" + segment(action) + "/undo", JSONObject())
                release(account.source != "mailbox", "")
            }
        }
    } else if (status in unfinishedSends) NessieSpinner(label = session.copy("Loading…"))
    // Checking again only asks. It never sends.
    if (checkFailed) NessieErrorState(session.copy("mail.verifyDraftFailed"), layout = NessieStateLayout.Inline,
        onRetry = { checkVersion++ })
    else if (action.isNotEmpty() && (status in unconfirmedSends || next == null && status !in unfinishedSends)) {
        PageButton(session.mail("mail.refresh"), actions.busy == null) { checkVersion++ }
    }
    if (next != null) PageButton(session.mail(next), actions.busy == null) {
        actions.submit("new", session.copy("mail.saveDraftFailed")) { finish(true) }
    }
    if (action.isEmpty() || opened == "sent" || status == "discarded") return
    LaunchedEffect(action, checkVersion, LocalGrantRevision.current) {
        checkFailed = false
        var unanswered = 0
        while (true) {
            val result = try {
                session.readMailSendAction(account, action)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }
            // An unanswered question changes nothing about the email.
            checkFailed = result == null
            if (result == null) {
                unanswered++
                if (status !in unfinishedSends || unanswered == 5) break
                delay(3_000)
                continue
            }
            undoUntil = parseTime(result.text("sendAfter"))?.time ?: 0L
            status = mailSendState(result.text("state"))
            if (status in unfinishedSends) {
                delay(1_500)
                continue
            }
            when (status) {
                "sent" -> finish(false)
                "cancelled", "draft" -> release(status == "draft", "")
                "ready" -> if (account.source == "mailbox") release(false, result.obj("delivery").text("reason"))
                    else status = "checking"
                "discarded", "delivery_unknown", "update_unknown" -> Unit
                else -> status = "checking"
            }
            break
        }
    }
}
