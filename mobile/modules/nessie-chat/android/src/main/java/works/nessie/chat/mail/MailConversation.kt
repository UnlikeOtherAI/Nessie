package works.nessie.chat

import android.text.Html
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

@Composable
internal fun MailThread(
    session: PageSession, account: AndroidMailAccount, grant: JSONObject,
    thread: String, folder: String?, actions: PageActions,
    onRemoved: () -> Unit = { session.emit("back") },
) {
    val context = LocalContext.current.applicationContext
    val endpoint = account.endpoint + "/threads/" + segment(thread)
    val path = clientsQuery(endpoint, mapOf("folder" to folder))
    val read = readPageWithPolicy(path, actions.version, clearOnAccessLoss = true) { session.get(path) }
    var marked by remember(path) { mutableStateOf<List<String>>(emptyList()) }
    var moving by remember(path) { mutableStateOf(false) }
    val data = read.value
    val messages = data?.rows("messages").orEmpty()
    val saveFile = rememberMailFileSaver(session, actions)
    var saveDocument by remember(path, read.accessLost) { mutableStateOf<MailFileSource?>(null) }
    var savedTitle by remember(path) { mutableStateOf("") }
    saveDocument?.let { file ->
        MailDocuments(session, { saveDocument = null }, file, onSaved = { savedTitle = it })
    }
    if (savedTitle.isNotEmpty()) PageNote(session.copy("Saved %@ to Nessie Documents.", savedTitle))
    val visible = pageCanAcknowledge() && saveDocument == null && !read.failed
    val ids = messages.map { it.id }.filter(String::isNotEmpty).distinct().take(200)
    LaunchedEffect(path, visible, ids, LocalGrantRevision.current) {
        if (visible && ids.isNotEmpty() && ids != marked) {
            try {
                session.post("$endpoint/read", JSONObject().put("folder", folder).put("messageIds", JSONArray(ids)))
                marked = ids
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // Opening the thread remains possible without write access.
            }
        }
    }
    if (read.failed) {
        NessieErrorState(session.mail("mail.loadConversationError"), onRetry = actions::refresh)
        return
    }
    if (data == null) {
        NessieSpinner(label = session.copy("Loading…"))
        return
    }
    val subject = messages.firstOrNull()?.text("subject").orEmpty().ifBlank { data.text("subject") }
    PageNote(subject.ifBlank { session.mail("mail.noSubject") })
    val finance = remember(path) { mutableStateOf<FinanceFile?>(null) }
    MailThreadActions(session, account, thread, folder, subject, messages, grant.text("scope") == "personal", finance)
    fun openSeededDraft(message: JSONObject, purpose: String, draft: MailLink) {
        actions.submit(purpose, session.copy("mail.saveDraftFailed")) {
            // Reopening the same compose doorway preserves edits and held sends.
            val seed = JSONArray(if (purpose == "mailto") {
                listOf(thread, message.id, draft.to, draft.subject, draft.body)
            } else listOf(purpose, folder, thread, message.id))
            val key = UUID.nameUUIDFromBytes(seed.toString().toByteArray(Charsets.UTF_8))
            val address = clientsQuery(account.path + "/compose", mapOf(
                "compose" to key.toString(), "folder" to folder.takeUnless { purpose == "mailto" },
            ))
            val store = ClientDraftStore(context, session.route.preferenceKey(mailDraftName(account, address)))
            if (store.read().length() == 0) {
                val form = JSONObject().put("toText", draft.to).put("subject", draft.subject).put("body", draft.body)
                store.save(JSONObject().put("form", form).put("createKey", UUID.randomUUID().toString()))
            }
            session.open(address)
        }
    }
    val rsvpActions = rememberActions()
    messages.forEach { message ->
        key(message.id) {
            NessieSection {
                PageNote(message.text("from"))
                PageNote(session.copy.date(message.text("receivedAt")))
                MailEnvelope(session, message)
                MailInvitation(session, endpoint, folder, message, grant.optBoolean("canSend"), rsvpActions)
                MailDeliveryFailure(session, message, grant.optBoolean("canCompose"), actions.busy == null) { draft ->
                    openSeededDraft(message, "resend", draft)
                }
                val raw = message.text("body")
                val composeLink: ((MailLink) -> Unit)? = if (!grant.optBoolean("canCompose")) null else { link ->
                    openSeededDraft(message, "mailto", link)
                }
                if (message.text("bodyFormat") == "html") {
                    MailReading(session, raw, message.id, message.optBoolean("blockedRemoteContent"), composeLink)
                } else PlainMailReading(session, raw, composeLink)
                val zip = message.text("downloadZipPath")
                if (zip.startsWith("$endpoint/messages/")) PageButton(session.copy("Download All (.zip)"), actions.busy == null) {
                    saveFile(zip, "attachments.zip")
                }
                message.rows("attachments").forEachIndexed { index, file ->
                    val name = file.text("filename").ifEmpty { file.text("name") }
                    val id = segment(message.id)
                    if (id.isNotEmpty() && name.isNotEmpty()) {
                        val base = "$endpoint/messages/$id/attachments/${file.optInt("index", index)}"
                        val url = clientsQuery(base, mapOf("folder" to folder))
                        key(message.id, url) {
                            PageAttachment(session, actions, name, url, file.attachmentContentType(), saveFile,
                                sizeBytes = file.optLong("sizeBytes", -1))
                        }
                        PageButton(session.copy("Save to Nessie Documents"), actions.busy == null) {
                            saveDocument = MailFileSource(base, name, folder, grant.text("scope") == "personal")
                        }
                        financeFile(message.id, index, file)?.let { item ->
                            PageButton(session.copy("Send to Finance"), actions.busy == null) { finance.value = item }
                        }
                    }
                }
                if (grant.optBoolean("canCompose") && message.id.isNotEmpty()) {
                    listOf("Reply" to "reply", "Reply All" to "replyAll", "Forward" to "forward").forEach { (label, mode) ->
                        PageButton(session.copy(label)) {
                            session.open(clientsQuery(account.path + "/compose",
                                mapOf("threadId" to thread, "reply" to message.id, "mode" to mode, "folder" to folder)))
                        }
                    }
                }
            }
        }
    }

    fun organise(action: String, target: String? = null) {
        actions.submit(action, session.copy("mail.organiseFailed")) {
            val result = session.post(account.endpoint + "/threads/organise", mailThreadBody(thread, action, folder, target))
            check(thread in result.confirmedMailThreads())
            if (action in setOf("archive", "trash", "move")) onRemoved() else actions.refresh()
        }
    }
    if (grant.text("status") != "revoked") {
        PageButton(session.copy("Mark unread"), actions.busy == null) { organise("mark_unread") }
        val flagged = data.optBoolean("flagged") || messages.any { it.optBoolean("flagged") }
        PageButton(session.copy(if (flagged) "Unflag" else "Flag"), actions.busy == null) {
            organise(if (flagged) "unflag" else "flag")
        }
        PageButton(session.copy("Archive"), actions.busy == null) { organise("archive") }
        PageButton(session.copy("Trash"), actions.busy == null) { organise("trash") }
        PageButton(session.copy("Move"), actions.busy == null) { moving = !moving }
        if (moving) MailFolders(session, account, actions) { organise("move", it) }
    }
}

@Composable
internal fun MailCompose(
    session: PageSession, account: AndroidMailAccount, grant: JSONObject, folder: String?, actions: PageActions,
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
    val store = rememberClientDraftStore(session, mailDraftName(account, address))
    var admissionRetry by remember(store) { mutableIntStateOf(0) }
    val admissionKey = Triple(store, LocalGrantRevision.current, admissionRetry)
    val initial = readPageWithPolicy(admissionKey, 0, clearOnAccessLoss = true) {
        snapshotFlow { actions.busy }.first { it == null }
        val receipt = session.recoverMailSendReceipt(account, store.read())
        loadMailComposeSeed(session, account, receipt, draftRoute, thread, reply, folder)
    }
    if (initial.failed) {
        NessieErrorState(session.copy("mail.verifyDraftFailed"), onRetry = { admissionRetry++ })
        return
    }
    val (seed, receipt, message, unsupported) = initial.value ?: run { NessieSpinner(label = session.copy("Loading…")); return }
    if (unsupported != null) {
        PageNote(session.mail("compose.unsupportedDraft"))
        for (file in unsupported) NessieAttachmentPill(file.text("filename"))
        CardLink(session, session.mail("compose.openGmailDraft"), GMAIL_DRAFTS_URL)
        PageButton(session.copy("Refresh")) { admissionRetry++ }
        return
    }
    val fields = receipt.optJSONObject("form") ?: initial.value?.proposal?.fields
    val self = grant.text("address")
    val originalTo = recipients(message?.optJSONArray("to").mailRecipients()).filterNot { it.equals(self, true) }
    val from = message?.let { recipients(it.text("replyTo").ifEmpty { it.text("from") }).firstOrNull() }.orEmpty()
    val primary = from.takeIf { it.isNotBlank() && !it.equals(self, true) }
    val replyTo = if (mode == "replyAll") (listOfNotNull(primary) + originalTo).distinctBy { it.lowercase() }
        else listOfNotNull(primary ?: originalTo.firstOrNull())
    var to by remember(address) {
        mutableStateOf(fields?.text("toText") ?: session.uri.getQueryParameter("to") ?: if (message != null && mode != "forward") {
            replyTo.joinToString(", ")
        } else seed.optJSONArray("to").mailRecipients())
    }
    var cc by remember(address) {
        val replyCc = recipients(message?.optJSONArray("cc").mailRecipients())
            .filterNot { candidate -> candidate.equals(self, true) || replyTo.any { it.equals(candidate, true) } }
        mutableStateOf(fields?.text("ccText") ?: if (mode == "replyAll") replyCc.distinctBy { it.lowercase() }.joinToString(", ")
        else seed.optJSONArray("cc").mailRecipients())
    }
    var bcc by remember(address) { mutableStateOf(fields?.text("bccText") ?: seed.optJSONArray("bcc").mailRecipients()) }
    var subject by remember(address) {
        mutableStateOf(fields?.text("subject") ?: session.uri.getQueryParameter("subject") ?: (message?.text("subject")?.ifBlank { null } ?: seed.text("subject")).let {
            when {
                message == null || it.isEmpty() -> it
                mode == "forward" -> if (it.startsWith("Fwd:", true)) it else "Fwd: $it"
                else -> if (it.startsWith("Re:", true)) it else "Re: $it"
            }
        })
    }
    var body by remember(address) {
        val initialText = if (message != null && mode == "forward") {
            val source = message.text("body")
            val text = if (message.text("bodyFormat") == "html") Html.fromHtml(mailBodyMarkup(source), Html.FROM_HTML_MODE_LEGACY).toString() else source
            "\n\n---------- ${session.copy("Forward")} ----------\n" +
                "${session.copy("From")}: ${message.text("from")}\n${session.copy("Subject")}: ${message.text("subject")}\n\n$text"
        } else if (message == null) seed.text("body") else ""
        mutableStateOf(fields?.text("body") ?: session.uri.getQueryParameter("body") ?: initialText)
    }
    var signature by remember(address) { mutableStateOf(seed.opt("includeSignature") as? Boolean) }
    var rich by remember(address) { mutableStateOf(seed.text("format") != "plain") }
    var draftId by remember(address) { mutableStateOf(receipt.mailProviderDraftId(draftRoute)) }
    var createKey by remember(address) { mutableStateOf(receipt.text("createKey").ifEmpty { UUID.randomUUID().toString() }) }
    var sendKey by remember(address) { mutableStateOf(UUID.randomUUID().toString()) }
    var sendId by remember(address) { mutableStateOf(receipt.text("actionId")) }
    var undoUntil by remember(address) { mutableLongStateOf(receipt.optLong("undoUntil")) }
    var sendingStatus by remember(address) { mutableStateOf(receipt.text("status")) }
    var pendingSend by remember(address) { mutableStateOf(receipt.optJSONObject("outgoing").takeIf { sendId.isEmpty() }) }
    var savedSnapshot by remember(address) { mutableStateOf<String?>(null) }
    val providerDraft = account.source in setOf("gmail", "microsoft")
    var attachments by remember(address) { mutableStateOf(seed.rows("attachments")) }
    var documents by remember(address) { mutableStateOf(seed.rows("documents")) }
    var forwarded by remember(address) { mutableStateOf(if (seed.has("forwarded"))
        seed.rows("forwarded").map { ForwardedFile(it.text("name"), it.obj("reference")) } else if (mode == "forward")
        forwardedFiles(account, thread, message, folder, 10 - attachments.size) else emptyList()) }
    var picking by remember { mutableStateOf(false) }
    val room = attachments.size + documents.size + forwarded.size < 10
    fun attach(file: JSONObject) {
        if (file.id.isNotEmpty() && room && attachments.none { it.id == file.id }) attachments = attachments + file
    }
    val pickFile = rememberMailFilePicker(session, actions, onUploaded = ::attach)
    val pickMedia = rememberMailFilePicker(session, actions, media = true, onUploaded = ::attach)
    val enabled = actions.busy == null && sendId.isEmpty() && pendingSend == null
    val call by AgentCalls.current.collectAsState()
    val mic = if (enabled && call == null) rememberDictationControl(session) {
        body = listOf(body, it).filter(String::isNotBlank).joinToString(" ")
    } else null
    val ready = enabled && mic?.active != true && recipients(to).isNotEmpty() && body.isNotBlank()

    fun payload(): JSONObject = JSONObject().put("to", JSONArray(recipients(to)))
        .put("cc", JSONArray(recipients(cc))).put("bcc", JSONArray(recipients(bcc)))
        .put("subject", subject.replace('\r', ' ').replace('\n', ' ')).put("body", body)
        .put("format", if (rich) "rich" else "plain").put("includeSignature", signature)
        .put("attachmentIds", JSONArray(attachments.filter { it.text("fingerprint").isEmpty() }.map { it.id }.filter(String::isNotEmpty)))
        .put("documentIds", JSONArray(documents.map { it.id }))
        .put("forwardedAttachments", JSONArray(forwarded.map { it.reference }))
        .apply {
            if (draftRoute.isNotEmpty() && account.source == "gmail") put("retainedAttachmentFingerprints",
                JSONArray(attachments.map { it.text("fingerprint") }.filter(String::isNotEmpty)))
            initial.value?.proposal?.let { proposal ->
                if (thread.isNotEmpty()) put("providerThreadId", thread)
                if (proposal.inReplyTo.isNotEmpty()) put("inReplyTo", proposal.inReplyTo)
            }
            if (message != null && mode != "forward") {
                put("providerThreadId", thread)
                message.text("messageId").takeIf(String::isNotEmpty)?.let { put("inReplyTo", it) }
            }
        }

    fun freeze(outgoing: JSONObject? = null): JSONObject {
        val form = JSONObject().put("toText", to).put("ccText", cc).put("bccText", bcc)
            .put("subject", subject).put("body", body).put("includeSignature", signature)
            .put("format", if (rich) "rich" else "plain")
            .put("attachments", JSONArray(attachments)).put("documents", JSONArray(documents))
            .put("forwarded", JSONArray(forwarded.map { JSONObject().put("name", it.name).put("reference", it.reference) }))
        val original = message?.let { JSONObject().put("id", it.id).put("messageId", it.text("messageId")) }
            ?: receipt.optJSONObject("form")?.optJSONObject("original")
        if (original != null) form.put("original", original)
        return JSONObject().put("form", form).put("outgoing", outgoing)
            .put("createKey", createKey).put("draftId", draftId)
    }

    suspend fun releaseSend() {
        val next = freeze()
        if (!receipt.has("verifyUpdate")) next.put("draftId", "").put("createKey", UUID.randomUUID().toString())
        store.save(next)
        admissionRetry++
        pendingSend = null
        sendingStatus = ""
        sendId = ""
    }

    suspend fun save(): JSONObject {
        val outgoing = payload()
        val snapshot = outgoing.toString()
        val current = draftId
        val path = account.endpoint + "/drafts"
        // Persist the creation key before any request that can create a draft.
        val updatingGmail = current.isNotEmpty() && account.source == "gmail"
        store.save(freeze().apply { if (updatingGmail) put("verifyUpdate", current) })
        val result = try {
            if (current.isEmpty()) session.post(path, outgoing.put("idempotencyKey", createKey))
            else session.exchange("$path/${segment(current)}", "PATCH", outgoing).obj("data")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            if (!updatingGmail) throw failure
            // The provider may have replaced the bytes. Recheck its action
            // before allowing further edits or continuing to Send.
            admissionRetry++
            throw failure
        }
        if (updatingGmail) store.save(freeze())
        if (current.isEmpty()) {
            check(result.id.isNotEmpty())
            draftId = result.id
            store.save(freeze())
        }
        savedSnapshot = snapshot
        return result
    }

    val snapshot = payload().toString()
    val admittedSnapshot = remember(address) { snapshot }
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
    if (store.editFailed && enabled) NessieErrorState(session.copy("mail.saveDraftFailed"),
        layout = NessieStateLayout.Inline, onRetry = { store.enqueueEdit(form) })
    LaunchedEffect(address, snapshot, pendingSend, sendId, mic?.active) {
        if (providerDraft && ready && snapshot != admittedSnapshot && snapshot != savedSnapshot) {
            delay(1_500)
            if (actions.busy == null) actions.submit("draft", session.copy("mail.saveDraftFailed")) { save() }
        }
    }
    if (sendId.isNotEmpty() || sendingStatus == "delivery_unknown") {
        LaunchedEffect(sendId) { actions.clearError() }
        val expected = sendId
        MailSendStatus(session, account, actions, expected, sendingStatus, undoUntil,
            release = { if (expected == sendId) releaseSend() },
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
    if (pendingSend == null) {
        MailRecipientField(session, "To", to, enabled) { to = it }
        MailRecipientField(session, "Cc", cc, enabled) { cc = it }
        MailRecipientField(session, "Bcc", bcc, enabled) { bcc = it }
        NessiePageMargin {
            NessieTextField(subject, { subject = it }, session.mail("compose.subject"), enabled = enabled, maxLength = 500)
        }
        NessiePageMargin {
            val label = session.mail("compose.message")
            if (rich && enabled) EmailBodyEditor(session, label, body, change = { body = it })
            else NessieTextArea(body, { body = it }, label, enabled = enabled)
        }
        if (enabled) {
            mic?.let {
                NessieIconButton(it.action.icon, it.action.label, it.action.onClick, enabled = it.action.enabled)
                DictationFeedback(it, session.copy)
            }
            NessieChipStrip {
                NessieChip(session.copy(if (rich) "Rich" else "Plain"), isSelected = rich, onClick = { rich = !rich })
            }
        }
        MailSignature(session, account, grant, actions, signature, enabled && mic?.active != true) { signature = it }
        if (savedSnapshot == snapshot) PageNote(session.copy("Draft saved"))
        attachments.forEach { file ->
            NessieAttachmentPill(file.text("filename").ifEmpty { file.text("name") },
                onRemove = if (enabled) ({ attachments = attachments - file }) else null)
        }
        forwarded.forEach { file ->
            NessieAttachmentPill(file.name, onRemove = if (enabled) ({ forwarded = forwarded - file }) else null)
        }
        documents.forEach { file ->
            NessieAttachmentPill(file.text("title"), onRemove = if (enabled) ({ documents = documents - file }) else null)
        }
        PageButton(session.mail("addAttachment"), enabled && room, pickFile)
        PageButton(session.copy("Photos and videos"), enabled && room, pickMedia)
        PageButton(session.copy("Attach from Nessie Documents"), enabled && room) { picking = true }
        if (picking) MailDocuments(session, { picking = false }, onPicked = { document, link ->
            if (link) {
                val title = document.text("title").ifEmpty { session.copy("Untitled document") }.replace("]", "\\]")
                val path = "/documents/${segment(document.text("spaceId"))}/${segment(document.id)}"
                body += (if (body.isBlank()) "" else "\n") + "[$title]($path)"
                rich = true
            } else if (documents.none { it.id == document.id }) documents = documents + document
        })
        if (providerDraft) PageButton(session.copy("Save"), ready) {
            actions.submit("draft", session.copy("mail.saveDraftFailed")) { save() }
        }
    }
    val media = EmailMediaReview(session, if (pendingSend == null) body else "")
    val canSubmit = ready && media.allowed || pendingSend != null && actions.busy == null && sendId.isEmpty()
    if (pendingSend != null) {
        if (actions.busy != null) NessieSpinner(label = session.copy("Loading…"))
        else PageNote(session.mail("compose.deliveryCheck"))
    }
    PageButton(if (pendingSend == null) session.copy("Send") else session.copy("Try again"), canSubmit && grant.optBoolean("canSend")) {
        actions.submit("send", session.copy("mail.sendFailed")) {
            val retrying = pendingSend != null
            val pendingAction = pendingSend?.text("draftId").orEmpty()
            if (pendingAction.isNotEmpty() && session.readMailSendAction(account, pendingAction).text("state") != "draft") {
                admissionRetry++
                return@submit
            }
            if (!retrying) media.validate(body)
            val outgoing = pendingSend ?: if (providerDraft) {
                val saved = save()
                val fingerprint = saved.text("contentFingerprint")
                check(draftId.isNotEmpty() && fingerprint.isNotEmpty())
                JSONObject().put("draftId", draftId).put("expectedFingerprint", fingerprint)
            } else payload().put("folder", folder).put("idempotencyKey", sendKey)
            val frozen = freeze(outgoing.put("holdMs", 15_000))
            store.save(frozen)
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
                    return@submit
                }
                if (mailSendRejected(status, code, retrying)) {
                    store.save(freeze())
                    pendingSend = null
                    admissionRetry++
                    throw error
                }
                // Check the frozen action now, while Undo is still available.
                // Admission reads the receipt and never repeats the POST.
                if (outgoing.text("draftId").isNotEmpty() && status != 401) admissionRetry++
                return@submit
            }
            undoUntil = parseTime(result.text("sendAfter"))?.time ?: 0L
            sendingStatus = result.text("status")
            when (sendingStatus) {
                "held", "sending", "dispatching", "cancelled" -> {
                    val action = result.text("actionId")
                    check(action.isNotEmpty())
                    store.save(frozen.put("actionId", action).put("status", sendingStatus).put("undoUntil", undoUntil))
                    sendId = action
                    pendingSend = null
                }
                "sent" -> { store.clear(); session.emit("back") }
                else -> {
                    if (outgoing.text("draftId").isNotEmpty()) admissionRetry++
                    return@submit
                }
            }
        }
    }
}

internal fun JSONArray?.mailRecipients(): String =
    (0 until (this?.length() ?: 0)).mapNotNull { index ->
        val item = this?.opt(index)
        when (item) {
            is String -> item
            is JSONObject -> item.text("email").ifEmpty { item.text("address") }
            else -> null
        }
    }.joinToString(", ")

internal fun recipients(value: String): List<String> = value.split(',', ';')
    .map { it.trim().substringAfterLast('<').substringBefore('>') }.filter(String::isNotBlank)

private fun mailDraftName(account: AndroidMailAccount, address: String) = "mail/send/${account.endpoint}/$address"
