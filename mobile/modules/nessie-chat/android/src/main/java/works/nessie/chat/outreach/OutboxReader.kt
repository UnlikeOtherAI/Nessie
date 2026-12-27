package works.nessie.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalFocusManager
import java.util.Date
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import org.json.JSONObject
import works.nessie.ui.*

private const val SAVE_DELAY_MS = 700L
private val answers = listOf("send", "schedule", "send-back", "skip")

/** One prepared message, opened as the letter it is. What is typed saves itself; Send stands in the bar
 * and every other answer is under More. */
@Composable
internal fun OutboxReader(
    session: PageSession, id: String, queuePath: String, filters: List<Pair<String, String>>, actions: PageActions,
) {
    fun label(key: String) = outreachCopy(session, key)
    val path = "$outboxApi/items/$id"
    val edit = remember(path, session.route.generation) { OutboxEdits.get(session.route, path) }
    val read = readPageWithPolicy(path, actions.version, clearOnAccessLoss = true) {
        try { session.get(path).also(edit::accept) }
        catch (failure: PageFailure) {
            if (failure.code in setOf("HTTP_403", "HTTP_404")) edit.clear()
            throw failure
        }
    }
    // A 401 withdraws the page while the draft survives. The hold survives with it.
    HoldLaunchPush(session, edit.unsaved || edit.writing)

    val admitted = read.value != null
    val item = edit.item
    val status = item.text("status")
    val email = item.text("channel") == "email"
    val body = edit.text("body")
    val busy = actions.busy != null
    val editable = admitted && edit.editable
    val from = edit.text("senderEndpointId").ifEmpty { item.text("endpointId") }

    val saves = rememberActions()
    val adding = rememberActions()
    val signing = rememberActions()
    val focus = LocalFocusManager.current
    val editor = rememberNessieRichTextState()
    var address by remember { mutableStateOf<OutboxAddress?>(null) }
    var panel by remember { mutableStateOf<OutboxPanel?>(null) }
    var leaving by remember { mutableStateOf(false) }
    var every by remember { mutableStateOf(false) }
    val justSent = remember(path) { OutboxStore.takeSent(session.route) }
    var date by remember(item.text("suggestedSendAt")) {
        mutableStateOf(parseTime(item.text("suggestedSendAt"))?.takeIf { it.after(Date()) }
            ?: Date(System.currentTimeMillis() + 3_600_000))
    }

    // The list keeps the row of this message as it is now, and shows it as seen.
    fun relist(answer: JSONObject) = OutboxStore.applyUpdated(session.route, queuePath, answer, filters)
    val version = item.optInt("contentVersion", 1)
    LaunchedEffect(admitted, version, item.optBoolean("seen")) {
        if (!admitted || item.optBoolean("seen")) return@LaunchedEffect
        OutboxStore.markSeen(session.route, queuePath, id, version)
        try { session.post("$path/seen", JSONObject()) }
        catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { /* The next reading says it again. */ }
    }

    // The addresses this person may send from, their own mailboxes among them.
    val senders = readPage(path to email, actions.version) {
        if (email) session.get("$outboxApi/email-senders").rows("senders") else emptyList()
    }.value.orEmpty()
    val requestId = segment(item.text("requestId"))
    val others = readPage(path to requestId, actions.version) {
        if (requestId.isEmpty() || item.isNull("agent")) 0
        else (session.get("$outboxApi/requests/$requestId").obj("counts").optInt("to_review") - 1).coerceAtLeast(0)
    }.value ?: 0
    val sender = senders.find { it.id == from }
    val signs = email && status in listOf("to_review", "scheduled")
    val signature = rememberComposerSignature(session, sender?.text("signatureAccountId").orEmpty().takeIf { signs }.orEmpty(),
        sender?.text("address").orEmpty(), signing)
    val review by rememberUpdatedState(rememberEmailReview(session, if (email && editable) body else ""))
    // The last answer stands while the next one is on its way, so the page keeps still under the text.
    var reviewed by remember { mutableStateOf(review) }
    SideEffect { if (review.settled) reviewed = review }

    // The server keeps no email without a subject or any text.
    val complete = body.isNotBlank() && (!email || edit.text("subject").isNotBlank())
    val keeps = editable && !busy && complete && edit.dirty
    // A half-written address waits until the person leaves the line.
    val savable = keeps && address == null
    val answering = admitted && item.optBoolean("canChange") && edit.conflict == null &&
        status in listOf("to_review", "scheduled") && item.isNull("staleFollowupConversationId")
    val senderAllowed = if (email && !item.isNull("agent")) sender != null else item.optBoolean("canSend")
    // The message goes from an address this person does not answer on, but it may go from one of theirs.
    val canChooseSender = editable && email && !item.isNull("requestId") && !senderAllowed && senders.isNotEmpty()
    val canSend = answering && complete && !busy && adding.busy == null && reviewed.allowed &&
        (senderAllowed || canChooseSender)

    fun change(key: String, value: Any) { if (actions.busy == null) edit.draft += key to value }
    val attachments = rememberOutreachAttachments(session, adding) { markup ->
        edit.draft += "body" to OutreachMarkup.added(markup, edit.text("body"))
    }
    fun said(error: Exception, other: String) = when {
        error !is PageFailure -> other
        error.detail?.text("code") == "OUTBOX_RECIPIENTS_INVALID" -> label("b.message.invalidAddresses")
        error.code == "HTTP_409" -> label("b.problem.conflict")
        else -> other
    }
    fun save() = saves.submitRecovering("save", { said(it, label("b.problem.checkSave")) }) {
        try { relist(edit.flush(session, path)) }
        catch (failure: PageFailure) {
            // Someone else changed it: reading it again shows both versions.
            if (failure.detail?.text("code") != "OUTBOX_REVISION_CONFLICT") throw failure
            actions.refresh()
        }
    }
    LaunchedEffect(edit.dirty, saves.error) {
        if (edit.editable && !edit.dirty && saves.error != null) saves.clearError()
    }
    LaunchedEffect(edit.draft, savable) {
        if (!savable) return@LaunchedEffect
        delay(SAVE_DELAY_MS)
        snapshotFlow { saves.busy }.first { it == null }
        save()
    }
    fun refresh() {
        if (savable) save()
        actions.refresh()
    }
    RefreshVisiblePage(session, read.loading || busy || saves.busy != null,
        interval = if (status == "sending") 4_000 else 30_000, refresh = ::refresh)
    SideEffect { edit.writing = editor.isFocused || address != null }
    DisposableEffect(edit) { onDispose { edit.writing = false } }
    LaunchedEffect(editable) { if (!editable) address = null }

    fun leave(kind: String, answer: JSONObject) {
        if (kind !in answers) return
        // An answered message makes room for the next one that waits.
        val next = if (kind == "send-back" && every && others > 0) null
            else OutboxOrder.adjacent(session.route, queuePath, id)
        if (kind == "send" && next != null && answer.text("status") in listOf("sent", "sending")) {
            val to = edit.draft["to"] as? String ?: ""
            val recipient = answer.obj("recipient")
            OutboxStore.sent(session.route, to.takeIf {
                email && it.isNotEmpty() && it != recipient.text("address")
            } ?: recipient.text("business").ifEmpty { recipient.text("name") })
        }
        session.open(if (next == null) queuePath else queuePath.replaceFirst(outboxHome, "$outboxHome/${segment(next)}"))
    }
    fun perform(kind: String) {
        focus.clearFocus()
        val failure = session.copy("Could not complete this action. Try again.")
        actions.submitRecovering(kind, { said(it, failure) }) {
            try {
                val approved = edit.draft
                val saved = edit.flush(session, path)
                // Never send words this person has not seen.
                if (edit.conflict != null || edit.dirty || edit.draft != approved || !saved.optBoolean("canChange"))
                    throw PageFailure("HTTP_409")
                saves.clearError()
                val input = clientMarketingBody("expectedRevision" to saved.getInt("revision"))
                if (kind in listOf("send", "schedule")) {
                    if (email && editable) {
                        snapshotFlow { review.settled }.first { it }
                        review.validate(edit.text("body"))
                    }
                    input.put("message", JSONObject(approved))
                }
                if (kind == "schedule") input.put("sendAt", wireTime(date))
                if (kind == "send-back") input.put("note", edit.note.trim()).put("everyWaiting", every && others > 0)
                val result = session.post("$path/$kind", input)
                if (result.id == id) edit.accept(result)
                relist(result)
                edit.note = ""
                panel = null
                leave(kind, result)
            } finally { actions.refresh() }
        }
    }
    fun show(next: OutboxPanel) {
        actions.clearError()
        focus.clearFocus()
        panel = next
    }
    /** Sending needs an address this person answers on. One is offered before anything goes out. */
    fun withSender(run: () -> Unit) { if (canChooseSender) show(OutboxPanel.Sender) else run() }

    // Back takes the last words along. If they cannot be saved it says why, and the next Back leaves.
    val waits = keeps && !leaving
    fun back() {
        if (!waits) return session.emit("back")
        leaving = true
        actions.submitRecovering("leave", { said(it, label("b.problem.checkSave")) }) {
            relist(edit.flush(session, path))
            session.emit("back")
        }
    }
    LaunchedEffect(edit.draft) { leaving = false }
    PageBackHandler(session, waits) { back() }

    val more = OutboxMore(session, edit, editable, canSend,
        show = ::show, schedule = { withSender { show(OutboxPanel.Schedule) } }, skip = { perform("skip") })
    val recipient = item.obj("recipient").clientMarketingLabel()
    NessieScreen(
        spacing = NessieSpace.s0,
        onRefresh = { refresh() },
        topBar = {
            Column {
                PageTopBar(recipient.takeIf { admitted && it.isNotEmpty() } ?: label("b.reader.title"),
                    leading = NessieBarLeading.Back { back() },
                    overflow = if (admitted) more.sections() else emptyList(),
                    primary = if (admitted && item.optBoolean("canChange") && status in listOf("to_review", "scheduled"))
                        NessieBarAction(NessieIconName.PaperPlane, label(outboxSendLabel(item)), enabled = canSend) {
                            withSender { perform("send") }
                        } else null)
                if (busy) NessieSpinner()
            }
        },
        floating = if (editor.isFocused && editable && email) ({
            NessieRichTextBar(editor, emailEditorLabels(session), attachments = attachments.menu)
        }) else null,
    ) {
        if (read.failed) NessieErrorState(session.copy("Could not load this message."),
            layout = if (admitted) NessieStateLayout.Inline else NessieStateLayout.Page, onRetry = actions::refresh)
        if (!admitted) {
            if (read.loading) NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            return@NessieScreen
        }
        OutboxNotices(session, edit, problem = (actions.error ?: saves.error).takeIf { panel == null }
            ?: adding.error.takeIf { attachments.kind == null },
            cannotSend = answering && !senderAllowed && !canChooseSender,
            justSent = justSent, retry = { actions.clearError(); adding.clearError(); refresh() }, perform = ::perform)
        OutboxLetter(session, edit, editable, senders, address, { address = it }, editor, signature, ::change)
        EmailReviewNotes(session, reviewed)
        OutboxContextSection(session, item, path) { session.open(it) }
    }
    OutreachAttachmentSheet(session, attachments)
    val open = panel ?: return
    val confirm = when (open) {
        OutboxPanel.Schedule -> NessieSheetAction(label("b.schedule.confirm"),
            canSend && date.after(Date()) && date.time <= System.currentTimeMillis() + SCHEDULE_LIMIT_MS, busy) { perform("schedule") }
        OutboxPanel.SendBack -> NessieSheetAction(label("b.sendBack.submit"), edit.note.isNotBlank() && !busy, busy) {
            perform("send-back")
        }
        else -> null
    }
    NessieSheet(label(open.title), isPresented = true, onClose = { panel = null }, confirm = confirm) {
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        when (open) {
            OutboxPanel.Schedule -> OutboxSchedulePanel(session, item, date) { date = it }
            OutboxPanel.SendBack -> OutboxSendBackPanel(session, edit.note, { edit.note = it }, others, every) { every = it }
            OutboxPanel.Sender -> OutboxSenderPanel(session, item.text("from"), senders) {
                change("senderEndpointId", it)
                panel = null
            }
        }
    }
}

private fun outboxSendLabel(item: JSONObject) = when {
    item.text("status") == "scheduled" -> "b.actions.sendNow"
    item.text("channel") == "email" -> "b.actions.sendEmail"
    item.text("channel") == "sms" -> "b.actions.sendSms"
    else -> "b.actions.sendNow"
}
