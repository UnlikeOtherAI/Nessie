package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

internal fun mailDraftName(mailbox: String, address: String) = "mail/send/$mailbox/$address"

private fun AndroidMailAccount.reference() = JSONObject().put("source", source).put("id", id)

/** Opens the unsent email of this address, in the mailbox the person chose for it. */
@Composable
internal fun MailComposer(
    session: PageSession, opened: AndroidMailAccount?, accounts: List<JSONObject>, folder: String?,
    actions: PageActions,
) {
    val open = accounts.filter { it.optBoolean("canCompose") }
    val senders = open.filter { it.text("status") == "active" }
    val first = opened ?: (senders.firstOrNull { it.optBoolean("canSend") } ?: open.firstOrNull())?.androidMailAccount()
    if (first == null) {
        PageNote(session.mail(if (accounts.isEmpty()) "mail.noAccounts" else "mail.draftUnavailable"))
        return
    }
    val store = rememberClientDraftStore(session, mailDraftName(opened?.endpoint ?: "any", session.route.address))
    RestoredClientRequest(session, store) { saved ->
        var sender by remember(store) {
            mutableStateOf(saved?.optJSONObject("sender")?.androidMailAccount()?.takeIf { it.valid } ?: first)
        }
        val grant = open.firstOrNull { it.androidMailAccount() == sender }
        if (grant != null) key(sender) {
            MailCompose(session, store, sender, grant, senders, folder, actions) { sender = it }
        } else NessiePageMargin {
            // The email was written for a mailbox the person no longer has. It never moves to another by itself.
            NessieNotice(session.mail("mail.accountMissing"), tone = NessieTone.Warning) {
                NessieLink(session.mail("compose.leaveDiscard"), {
                    actions.submit("discard", session.copy("mail.saveDraftFailed")) {
                        store.clear()
                        session.emit("back")
                    }
                }, destructive = true)
            }
        }
    }
}

/** Gmail holds something in this draft that Nessie would lose by writing it. It stays as it is. */
@Composable
private fun MailUneditableDraft(session: PageSession, files: List<JSONObject>, reason: String, reload: () -> Unit) {
    NessiePageMargin {
        NessieNotice(session.mail(if (reason == "attachments") "compose.attachmentsDraft"
            else "compose.unsupportedDraft"), tone = NessieTone.Warning)
    }
    for (file in files) NessieAttachmentPill(file.text("filename"))
    CardLink(session, session.mail("compose.openGmailDraft"), GMAIL_DRAFTS_URL)
    PageButton(session.mail("mail.refresh"), onClick = reload)
}

@Composable
private fun MailCompose(
    session: PageSession, store: ClientDraftStore, account: AndroidMailAccount, grant: JSONObject,
    senders: List<JSONObject>, folder: String?, actions: PageActions, onSender: (AndroidMailAccount) -> Unit,
) {
    val address = session.route.address
    val draftRoute = session.uri.getQueryParameter("draftId").orEmpty()
    val thread = session.uri.getQueryParameter("threadId").orEmpty()
    val forward = session.uri.getQueryParameter("forward")
    val reply = session.uri.getQueryParameter("reply") ?: forward.orEmpty()
    val rawMode = session.uri.getQueryParameter("mode")
    val mode = when {
        rawMode == "reply_all" || session.uri.getQueryParameter("replyAll") == "1" -> "replyAll"
        forward != null -> "forward"
        else -> rawMode
    }
    val saving = rememberActions()
    val media = rememberActions()
    // Uploads outlive a renewed sign-in, which reads the draft again.
    val scope = rememberCoroutineScope()
    val uploads = remember(scope) { MailUploads(scope) }
    var admissionRetry by remember(store) { mutableIntStateOf(0) }
    // Outlives the reading that puts the email back: its writer has to know why it is back.
    var notSent by remember(store) { mutableStateOf("") }
    val admissionKey = Triple(store, LocalGrantRevision.current, admissionRetry)
    val initial = readPageWithPolicy(admissionKey, 0, clearOnAccessLoss = true) {
        snapshotFlow { actions.busy ?: saving.busy }.first { it == null }
        val receipt = session.recoverMailSendReceipt(account, store.read())
        loadMailComposeSeed(session, account, receipt, draftRoute, thread, reply, folder)
    }
    if (initial.failed) {
        NessieErrorState(session.copy("mail.verifyDraftFailed"), onRetry = { admissionRetry++ })
        return
    }
    val seed = initial.value ?: run { NessieSpinner(label = session.copy("Loading…")); return }
    val receipt = seed.receipt
    val message = seed.source
    if (seed.unsupportedFiles != null) {
        MailUneditableDraft(session, seed.unsupportedFiles, seed.unsupportedReason) { admissionRetry++ }
        return
    }
    val draft = remember(address) {
        MailDraftFields(session.mailDraftStart(account, grant.text("address"), seed, mode, thread, folder))
    }
    var draftId by remember(address) { mutableStateOf(receipt.mailProviderDraftId(draftRoute)) }
    var createKey by remember(address) {
        mutableStateOf(receipt.text("createKey").ifEmpty { UUID.randomUUID().toString() })
    }
    var sendKey by remember(address) { mutableStateOf(UUID.randomUUID().toString()) }
    var sendId by remember(address) { mutableStateOf(receipt.text("actionId")) }
    var undoUntil by remember(address) { mutableLongStateOf(receipt.optLong("undoUntil")) }
    var sendingStatus by remember(address) { mutableStateOf(receipt.text("status")) }
    var pendingSend by remember(address) {
        mutableStateOf(receipt.optJSONObject("outgoing").takeIf { sendId.isEmpty() })
    }
    val team = readPage("mail-team" to session.route.owner, 0) { session.mailTeam() }
    val providerDraft = account.source in setOf("gmail", "microsoft")
    var conflict by remember(address) { mutableStateOf(false) }
    var updateOpen by remember(address) { mutableStateOf(false) }
    var checked by remember(address) { mutableStateOf(false) }
    var discarding by remember { mutableStateOf(false) }
    val enabled = actions.busy == null && sendId.isEmpty() && pendingSend == null
    val call by AgentCalls.current.collectAsState()
    val mic = if (enabled && call == null) rememberDictationControl(session) {
        draft.append(it)
    } else null
    LaunchedEffect(draft, uploads.arrived) { uploads.hand(draft) }
    // An email never leaves without a file the person added: each arrives, or is taken out, first.
    val settled = !uploads.pending && media.busy == null && mic?.active != true
    val ready = enabled && settled && draft.complete

    fun payload(): JSONObject = draft.payload(account.source).apply {
        seed.proposal?.let { proposal ->
            if (thread.isNotEmpty()) put("providerThreadId", thread)
            if (proposal.inReplyTo.isNotEmpty()) put("inReplyTo", proposal.inReplyTo)
        }
        if (message != null && mode != "forward") {
            put("providerThreadId", message.text("threadId").ifEmpty { thread })
            message.text("messageId").takeIf(String::isNotEmpty)?.let { put("inReplyTo", it) }
            // The whole chain, spelled as its senders spelled it: other mail systems compare these exactly.
            message.optJSONArray("replyReferences")?.takeIf { it.length() > 0 }?.let { put("references", it) }
        }
    }

    val content = payload().toString()
    val snapshot = remember(content) { PersonFiles.digest(content) }
    val admittedSnapshot = remember(address) { snapshot }
    // Sent as it stands, a provider's draft is not written again: writing it anew drops its company signature.
    var saved by remember(address) {
        val kept = if (receipt.has("form")) receipt.obj("saved").text("content") else admittedSnapshot
        val live = seed.fingerprint.takeIf { it.isNotEmpty() && kept.isNotEmpty() }
        mutableStateOf(live?.takeIf { !receipt.has("form") || receipt.obj("saved").text("fingerprint") == it }
            ?.let { kept to it })
    }

    fun freeze(outgoing: JSONObject? = null): JSONObject {
        val form = draft.keep()
        val original = message?.let { JSONObject().put("id", it.id).put("messageId", it.text("messageId")) }
            ?: receipt.optJSONObject("form")?.optJSONObject("original")
        if (original != null) form.put("original", original)
        return JSONObject().put("form", form).put("outgoing", outgoing).put("sender", account.reference())
            .put("createKey", createKey).put("draftId", draftId)
            .put("verifyUpdate", draftId.takeIf { updateOpen && it.isNotEmpty() })
            .put("saved", saved?.let { JSONObject().put("content", it.first).put("fingerprint", it.second) })
    }

    suspend fun releaseSend(kept: Boolean) {
        // The provider's draft is the same email: writing on it again leaves one draft, not two.
        val next = freeze()
        if (!kept) next.put("draftId", "").put("createKey", UUID.randomUUID().toString())
        next.remove("verifyUpdate")
        store.save(next)
        admissionRetry++
        // An undone send answers to its old key for ever. The next Send is a new one.
        sendKey = UUID.randomUUID().toString()
        pendingSend = null
        sendingStatus = ""
        sendId = ""
    }

    /** Writes the provider's draft and answers with its fingerprint. Never two at once. */
    suspend fun save(): String {
        val outgoing = payload()
        val text = PersonFiles.digest(outgoing.toString())
        saved?.takeIf { it.first == text }?.let { return it.second }
        val current = draftId
        val path = account.endpoint + "/drafts"
        if (updateOpen) {
            // An earlier change got no answer. Its action says whether the draft can be written on.
            if (session.readMailSendAction(account, current).text("state") != "draft") {
                admissionRetry++
                throw PageFailure("MAIL_DRAFT_NOT_READY")
            }
            updateOpen = false
        }
        updateOpen = current.isNotEmpty() && account.source == "gmail"
        // Persist the creation key before any request that can create a draft.
        store.save(freeze())
        val result = try {
            if (current.isEmpty()) session.post(path, outgoing.put("idempotencyKey", createKey))
            else session.exchange("$path/${segment(current)}", "PATCH", outgoing).obj("data")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            if (failure.refusedForGood) updateOpen = false
            if (current.isEmpty() && failure.mailCode == "DRAFT_CHANGED") conflict = true
            throw failure
        }
        val fingerprint = result.text("contentFingerprint")
        check(result.id.isNotEmpty() && fingerprint.isNotEmpty())
        updateOpen = false
        draftId = result.id
        conflict = false
        saved = text to fingerprint
        store.save(freeze())
        return fingerprint
    }

    suspend fun removeCreatedDraft() {
        // Only one the composer put there itself. A draft opened from elsewhere is not the composer's to remove.
        if (draftId.isEmpty() || draftId == draftRoute) return
        val base = if (account.source == "gmail") "/api/v1/comms/gmail/drafts/" else account.endpoint + "/drafts/"
        try {
            session.exchange(base + segment(draftId), "DELETE")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The provider keeps an unsent draft. The person can remove it there.
        }
    }

    suspend fun saves() { snapshotFlow { saving.busy }.first { it == null } }

    val form = freeze()
    val formKey = form.toString()
    val initialForm = remember(address) { formKey }
    var edited by remember(address) { mutableStateOf(receipt.has("form")) }
    DisposableEffect(store, formKey, pendingSend == null && sendId.isEmpty()) {
        if (pendingSend == null && sendId.isEmpty() && (edited || formKey != initialForm)) {
            edited = true
            store.enqueueEdit(form)
        }
        onDispose { }
    }
    if (store.editFailed && enabled) NessieErrorState(session.mail("compose.draftNotKept"),
        layout = NessieStateLayout.Inline, onRetry = { store.enqueueEdit(form) })
    var tried by remember(address) { mutableStateOf("") }
    LaunchedEffect(address, snapshot, ready, conflict, saving.busy == null) {
        val changed = snapshot != admittedSnapshot && snapshot != saved?.first && snapshot != tried
        if (providerDraft && ready && !conflict && changed && saving.busy == null) {
            delay(1_500)
            tried = snapshot
            // The phone already holds the text. Send says why the mailbox would not take it.
            saving.submit("draft", "") { save() }
        }
    }
    if (sendId.isNotEmpty() || sendingStatus == "delivery_unknown") {
        LaunchedEffect(sendId) { actions.clearError() }
        val expected = sendId
        MailSendStatus(session, account, actions, expected, sendingStatus, undoUntil,
            release = { kept, why -> if (expected == sendId) { notSent = why; releaseSend(kept) } },
            finish = { acknowledged ->
                if (expected == sendId) {
                    store.clear()
                    if (acknowledged) session.open(clientsQuery(account.path + "/compose",
                        mapOf("compose" to UUID.randomUUID().toString(), "folder" to folder)))
                    else session.emit("back")
                }
            })
        return
    }

    fun switchSender(next: AndroidMailAccount) = actions.submit("sender", session.copy("mail.saveDraftFailed")) {
        saves()
        removeCreatedDraft()
        store.save(freeze().put("sender", next.reference()).put("draftId", "")
            .put("createKey", UUID.randomUUID().toString()).apply { remove("verifyUpdate") })
        onSender(next)
    }

    fun discard() = actions.submit("discard", session.copy("mail.saveDraftFailed")) {
        saves()
        removeCreatedDraft()
        store.clear()
        session.emit("back")
    }

    if (pendingSend == null) {
        val movable = thread.isEmpty() && draftRoute.isEmpty() && seed.proposal == null && draft.held.isEmpty()
        MailFrom(session, account, grant, if (movable) senders else emptyList(), enabled, ::switchSender)
        if (!grant.optBoolean("canSend")) NessiePageMargin {
            NessieNotice(session.mail("compose.cannotSend"), tone = NessieTone.Warning) {
                NessieLink(session.mail("mail.openSettings"), {
                    session.open(account.settingsPath(grant.text("scope") == "shared"))
                })
            }
        }
        if (notSent.isNotEmpty()) NessiePageMargin {
            NessieNotice(session.mail("compose.notSent", mailDeliveryReason(notSent, session.copy)),
                tone = NessieTone.Warning)
        }
        if (conflict) NessiePageMargin {
            NessieNotice(session.mail("compose.draftConflict"), tone = NessieTone.Warning) {
                NessieLink(session.mail("compose.newGmailDraft"), {
                    createKey = UUID.randomUUID().toString()
                    conflict = false
                    tried = ""
                })
            }
        }
        val people = seed.people + team.value.orEmpty()
        val used = draft.addresses
        MailRecipientField(session, session.copy("To"), draft.to, enabled, checked, used, people) { draft.to = it }
        MailRecipientField(session, session.copy("Cc"), draft.cc, enabled, checked, used, people) { draft.cc = it }
        MailRecipientField(session, session.copy("Bcc"), draft.bcc, enabled, checked, used, people) { draft.bcc = it }
        NessiePageMargin {
            NessieTextField(draft.subject, { draft.subject = it }, session.mail("compose.subject"), enabled = enabled,
                maxLength = 500)
        }
        NessiePageMargin {
            val label = session.mail("compose.message")
            if (draft.rich && enabled) EmailBodyEditor(session, label, draft.body, change = { draft.body = it })
            else NessieTextArea(draft.body, { draft.body = it }, label, enabled = enabled)
            if (draft.rich) OutreachPictures(session, draft.body, if (enabled) ({ draft.body = it }) else null)
        }
        if (enabled) {
            mic?.let {
                NessieIconButton(it.action.icon, it.action.label, it.action.onClick, enabled = it.action.enabled)
                it.cancel?.let { cancel -> NessieIconButton(cancel.icon, cancel.label, cancel.onClick) }
                DictationFeedback(it, session.copy)
            }
            NessieChipStrip {
                NessieChip(session.mail("compose.plain"), isSelected = !draft.rich, onClick = { draft.format(!draft.rich) })
            }
        }
        MailComposeAttach(session, account, draft, uploads, media, enabled)
        MailComposeFiles(session, draft, uploads, enabled)
        MailSignature(session, account, grant, actions, draft.signature, enabled && mic?.active != true) {
            draft.signature = it
        }
        if (saving.busy != null) PageNote(session.mail("compose.savingDraft"))
        else if (saved?.first == snapshot && snapshot != admittedSnapshot) PageNote(session.mail("compose.draftSaved"))
    }
    val review = EmailMediaReview(session, if (pendingSend == null) draft.body else "")
    if (pendingSend != null) {
        if (actions.busy != null) NessieSpinner(label = session.copy("Loading…"))
        else NessiePageMargin { NessieNotice(session.mail("compose.unknownDelivery"), tone = NessieTone.Warning) }
    }
    val canSubmit = ready && review.allowed || pendingSend != null && actions.busy == null && sendId.isEmpty()

    suspend fun send(again: Boolean = true) {
        val retrying = pendingSend != null
        val pendingAction = pendingSend?.text("draftId").orEmpty()
        if (pendingAction.isNotEmpty() && session.readMailSendAction(account, pendingAction).text("state") != "draft") {
            admissionRetry++
            return
        }
        if (!retrying) review.validate(draft.body)
        val outgoing = pendingSend ?: if (providerDraft) {
            saves()
            val fingerprint = save()
            JSONObject().put("draftId", draftId).put("expectedFingerprint", fingerprint)
        } else payload().put("folder", folder).put("idempotencyKey", sendKey)
        val frozen = freeze(outgoing.put("holdMs", 15_000))
        store.save(frozen)
        notSent = ""
        pendingSend = outgoing
        val result = try {
            session.post(account.endpoint + "/send", outgoing)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            val failure = error as? PageFailure
            val status = failure?.code?.removePrefix("HTTP_")?.toIntOrNull()
            val code = failure?.detail?.text("code")
            val action = smtpReceiptId(account.source, code, failure?.details?.text("actionId"))
            if (action != null) {
                sendId = action
                sendingStatus = if (action.isEmpty()) "delivery_unknown" else "checking"
                store.save(frozen.put("actionId", action).put("status", sendingStatus))
                return
            }
            if (mailSendRejected(status, code, retrying)) {
                if (code == "DRAFT_CHANGED") saved = null
                if (code.orEmpty().startsWith("EMAIL_")) sendKey = UUID.randomUUID().toString()
                store.save(freeze())
                pendingSend = null
                // Changed elsewhere since it was read. What the person sees here is written over it, once.
                if (code == "DRAFT_CHANGED" && providerDraft && again) return send(again = false)
                throw error
            }
            // Check the frozen action now, while Undo is still available.
            // Admission reads the receipt and never repeats the POST.
            if (outgoing.text("draftId").isNotEmpty() && status != 401) admissionRetry++
            return
        }
        undoUntil = parseTime(result.text("sendAfter"))?.time ?: 0L
        sendingStatus = mailSendState(result.text("status"))
        val action = result.text("actionId").ifEmpty { outgoing.text("draftId") }
        when {
            sendingStatus == "sent" -> {
                store.clear()
                session.emit("back")
            }
            action.isEmpty() -> {
                sendingStatus = "delivery_unknown"
                store.save(frozen.put("status", sendingStatus))
            }
            else -> {
                store.save(frozen.put("actionId", action).put("status", sendingStatus).put("undoUntil", undoUntil))
                sendId = action
                pendingSend = null
            }
        }
    }

    PageButton(if (pendingSend == null) session.copy("Send") else session.copy("Try again"),
        canSubmit && grant.optBoolean("canSend")) {
        draft.commit()
        checked = true
        if (pendingSend != null || draft.addresses.all(::validMailAddress)) {
            actions.submitRecovering("send", { session.mailRefusal(it, "compose.sendFailed") }) { send() }
        }
    }
    if (pendingSend != null) PageButton(session.mail("compose.checkedSent"), actions.busy == null) {
        actions.submit("new", session.copy("mail.saveDraftFailed")) {
            store.clear()
            session.open(clientsQuery(account.path + "/compose",
                mapOf("compose" to UUID.randomUUID().toString(), "folder" to folder)))
        }
    } else NessiePageMargin {
        NessieLink(session.mail("compose.leaveDiscard"), { if (enabled) discarding = true }, destructive = true)
    }
    NessieConfirm(discarding, session.mail("compose.leaveTitle"), session.mail("compose.leaveDiscard"),
        session.mail("compose.leaveStay"), { discarding = false; discard() }, { discarding = false },
        message = session.mail("compose.leaveBody"))
}
