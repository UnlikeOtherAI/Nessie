package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** A draft the person may read, or only what became of it: Gmail drops a draft once it is sent or discarded. */
private class MailDraftReading(val grant: JSONObject?, val draft: JSONObject?, val action: JSONObject?)

private suspend fun PageSession.mailDraftAction(account: AndroidMailAccount, draft: String): JSONObject? = try {
    readMailSendAction(account, draft)
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    null
}

private suspend fun PageSession.readMailDraftCard(
    account: AndroidMailAccount, draftId: String, path: String,
): MailDraftReading {
    val grant = page("$MAIL_API/accounts").rows("data").firstOrNull { it.androidMailAccount() == account }
    if (grant?.optBoolean("canCompose") != true) return MailDraftReading(grant, null, null)
    val draft = try {
        get(path)
    } catch (failure: PageFailure) {
        val action = mailDraftAction(account, draftId)
        if (action == null || action.text("state") == "draft") throw failure
        return MailDraftReading(grant, null, action)
    }
    check(draft.id == draftId)
    if (draft.text("connectionId") != account.id) return MailDraftReading(grant, null, null)
    return MailDraftReading(grant, draft, draft)
}

/**
 * The Gmail draft an agent prepared, where it was asked for (`GmailDraftCardView`): read, sent, edited, discarded,
 * and a send taken back, without leaving the conversation. Gmail holds the text; the message names only the draft.
 */
@Composable
internal fun MailDraftCard(session: PageSession, accountId: String, draftId: String, editPath: String) {
    val account = AndroidMailAccount("gmail", accountId)
    val path = "/api/v1/comms/gmail/drafts/" + segment(draftId)
    val actions = rememberActions()
    val read = readPageWithPolicy("mail-draft|${session.route.owner}|$path", actions.version,
        clearOnAccessLoss = true) { session.readMailDraftCard(account, draftId, path) }
    // What a press or a later question found out, until the draft is read again.
    var later by remember(draftId) { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(read.value) { later = null }
    val presented = LocalPagePresented.current
    var seen by remember { mutableStateOf(false) }
    LaunchedEffect(presented) {
        // The person may have changed or sent it in the composer.
        if (presented && seen) actions.refresh()
        if (presented) seen = true
    }
    val action = later ?: read.value?.action
    val state = mailSendState(action?.text("state").orEmpty())
    val moves = action != null && (state in unfinishedSends || state == "checking")
    LaunchedEffect(moves, presented) {
        while (moves && presented) {
            delay(1_500)
            if (actions.busy != null) continue
            val found = session.mailDraftAction(account, draftId) ?: continue
            if (found.text("state") == "draft") actions.refresh() else later = found
        }
    }
    /** A lost answer leaves open what happened. The draft's own state says, and until it does nothing is offered. */
    suspend fun change(run: suspend () -> Unit) {
        try {
            run()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            val found = session.mailDraftAction(account, draftId)
            val still = found?.text("state") == "draft"
            when {
                still -> actions.refresh()
                found != null -> later = found
                !error.refusedForGood -> later = JSONObject().put("state", "checking")
            }
            if (still || error.refusedForGood) throw error
        }
    }
    NessieCard {
        val (pill, tone) = when (state) {
            "sent" -> "draftCard.sent" to NessieTone.Success
            "held", "sending", "dispatching" -> "draftCard.sending" to NessieTone.Warning
            "discarded" -> "draftCard.discarded" to NessieTone.Neutral
            else -> null to NessieTone.Neutral
        }
        NessieCardHeader(session.mail("draftCard.title"), status = pill?.let { session.mail(it) }, tone = tone)
        if (read.failed) {
            PageNote(
                session.mail(if (read.accessLost) "draftCard.unavailable" else "draftCard.couldNotLoad"), margin = false,
            )
            NessieLink(session.mail("draftCard.retry"), actions::refresh)
            return@NessieCard
        }
        val reading = read.value
        if (reading == null) {
            NessieSpinner(label = session.mail("draftCard.loading"))
            return@NessieCard
        }
        if (action == null) {
            PageNote(session.mail("draftCard.unavailable"), margin = false)
            MailDraftSettings(session, reading.grant)
            return@NessieCard
        }
        reading.draft?.let { MailDraftText(session, it) }
        val undoUntil = parseTime(action.text("sendAfter"))?.time ?: 0L
        if (moves) MailDraftProgress(session, actions, state, undoUntil) {
            change {
                session.post("$MAIL_API/send-actions/" + segment(draftId) + "/undo", JSONObject())
                later = null
                actions.refresh()
            }
        } else if (state in unconfirmedSends) {
            NessieNotice(session.mail(mailSendSentence(state, false)), tone = NessieTone.Warning)
        }
        actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
        val draft = reading.draft
        if (state == "draft" && draft != null) MailDraftButtons(
            session, actions, reading.grant, draft, editPath,
            send = {
                change {
                    val answer = session.post("$path/send",
                        JSONObject().put("expectedFingerprint", draft.text("contentFingerprint")))
                    later = JSONObject().put("state", if (answer.text("status") == "sent") "sent" else "sending")
                        .put("sendAfter", answer.text("sendAfter"))
                }
            },
            discard = { change { later = session.exchange(path, "DELETE").obj("data") } },
        )
    }
}

@Composable
private fun MailDraftSettings(session: PageSession, grant: JSONObject?) {
    if (grant != null) NessieLink(session.mail("mail.openSettings"), { session.open(grant.mailSettingsPath()) })
}

@Composable
private fun MailDraftText(session: PageSession, draft: JSONObject) {
    val context = LocalContext.current
    var whole by remember(draft.id) { mutableStateOf(false) }
    for ((label, field) in listOf("To" to "to", "Cc" to "cc", "Bcc" to "bcc")) {
        val people = draft.cardStrings(field).filter(String::isNotBlank)
        if (people.isNotEmpty()) NessieText(
            session.copy(label) + ": " + people.joinToString(", "), role = NessieTextRole.Caption, selectable = true,
        )
    }
    NessieText(draft.text("subject").ifEmpty { session.mail("mail.noSubject") }, role = NessieTextRole.BodyStrong)
    val body = draft.text("body")
    NessieText(body, maxLines = if (whole) Int.MAX_VALUE else 12, selectable = true)
    if (body.length > 600) {
        NessieLink(session.mail(if (whole) "draftCard.showLess" else "draftCard.showFullEmail"), { whole = !whole })
    }
    for (file in draft.rows("attachments")) {
        val bytes = file.optLong("sizeBytes")
        NessieAttachmentPill(file.text("filename"),
            detail = if (bytes > 0) attachmentSize(context, session.copy, bytes) else null)
    }
}

@Composable
private fun MailDraftProgress(
    session: PageSession, actions: PageActions, state: String, undoUntil: Long, undo: suspend () -> Unit,
) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(undoUntil) {
        while (undoUntil > now) {
            delay(500)
            now = System.currentTimeMillis()
        }
    }
    if (state !in setOf("held", "sending") || undoUntil <= now) {
        return PageNote(session.mail(mailSendSentence(state, false)), margin = false)
    }
    PageNote(session.mail("compose.sendingCountdown", (undoUntil - now + 999) / 1_000), margin = false)
    NessieButton(session.mail("compose.undoSend"), {
        actions.submitRecovering("undo", { error ->
            val late = (error as? PageFailure)?.code == "HTTP_409"
            session.mail(if (late) "compose.alreadySent" else "compose.undoFailed")
        }, undo)
    }, size = NessieButtonSize.Compact, isLoading = actions.busy != null)
}

@Composable
private fun MailDraftButtons(
    session: PageSession, actions: PageActions, grant: JSONObject?, draft: JSONObject, editPath: String,
    send: suspend () -> Unit, discard: suspend () -> Unit,
) {
    var discarding by remember { mutableStateOf(false) }
    val mayWrite = draft.optBoolean("editable")
    val maySend = grant?.optBoolean("canSend") == true
    if (!maySend) {
        PageNote(session.mail("compose.sendUnavailable"), margin = false)
        MailDraftSettings(session, grant)
    } else if (!mayWrite) {
        PageNote(session.mail(if (draft.text("unsupportedReason") == "attachments") "compose.attachmentsDraft"
            else "compose.unsupportedDraft"), margin = false)
        CardLink(session, session.mail("compose.openGmailDraft"), GMAIL_DRAFTS_URL)
    }
    val ready = actions.busy == null
    NessieButtonRow {
        NessieButton(session.mail("draftCard.send"), {
            actions.submitRecovering("send", { error ->
                if (error.mailCode == "DRAFT_CHANGED") session.mail("draftCard.changed")
                else session.mailRefusal(error, "compose.sendFailed")
            }, send)
        }, variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact,
            isLoading = actions.busy == "send", enabled = ready && mayWrite && maySend)
        NessieButton(session.mail("draftCard.edit"), { session.open(editPath) },
            size = NessieButtonSize.Compact, enabled = ready)
        NessieButton(session.mail("compose.leaveDiscard"), { discarding = true }, variant = NessieButtonVariant.Plain,
            size = NessieButtonSize.Compact, destructive = true, enabled = ready)
    }
    NessieConfirm(discarding, session.mail("compose.leaveTitle"), session.mail("compose.leaveDiscard"),
        session.copy("Cancel"), onConfirm = {
            actions.submit("discard", session.mail("draftCard.discardFailed")) { discard() }
        }, onDismiss = { discarding = false })
}
