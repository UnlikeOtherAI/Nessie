package works.nessie.chat

import android.text.Html
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

@Composable
internal fun MailThread(
    session: PageSession, account: AndroidMailAccount, grant: JSONObject,
    thread: String, folder: String?, actions: PageActions,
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
    PageNote(messages.firstOrNull()?.text("subject").orEmpty().ifBlank {
        data.text("subject").ifBlank { session.mail("mail.noSubject") }
    })
    messages.forEach { message ->
        NessieSection {
            PageNote(message.text("from"))
            PageNote(session.copy.date(message.text("receivedAt")))
            val raw = message.text("body")
            if (message.text("bodyFormat") == "html") {
                MailReading(
                    session, raw, message.id, message.optBoolean("blockedRemoteContent"),
                    onCompose = if (!grant.optBoolean("canCompose")) null else { link ->
                        actions.submit("mailto", session.mail("mail.draftUnavailable")) {
                            // A second tap must preserve the existing draft or held send.
                            val seed = JSONArray(listOf(thread, message.id, link.to, link.subject, link.body))
                            val key = UUID.nameUUIDFromBytes(seed.toString().toByteArray())
                            val address = account.path + "/compose?compose=$key"
                            val store = ClientDraftStore(
                                context, session.route.preferenceKey(mailDraftName(account, address)),
                            )
                            if (store.read().length() == 0) {
                                val form = JSONObject().put("toText", link.to)
                                    .put("subject", link.subject).put("body", link.body)
                                store.save(JSONObject().put("form", form).put("createKey", UUID.randomUUID().toString()))
                            }
                            session.open(address)
                        }
                    },
                )
            } else PlainMailReading(session, raw)
            val zip = message.text("downloadZipPath")
            if (zip.startsWith("$endpoint/messages/")) PageButton(session.copy("Download All (.zip)"), actions.busy == null) {
                saveFile(zip, "attachments.zip")
            }
            message.rows("attachments").forEachIndexed { index, file ->
                val name = file.text("filename").ifEmpty { file.text("name") }
                val url = file.text("downloadPath").ifEmpty {
                    val id = segment(message.id)
                    if (id.isEmpty()) "" else clientsQuery("$endpoint/messages/$id/attachments/$index",
                        mapOf("folder" to folder))
                }
                if (url.startsWith("$endpoint/messages/") && name.isNotEmpty()) {
                    NessieAttachmentPill(name, onClick = if (actions.busy == null) ({ saveFile(url, name) }) else null)
                    PageButton(session.copy("Save to Nessie Documents"), actions.busy == null) {
                        val base = "$endpoint/messages/${segment(message.id)}/attachments/$index"
                        saveDocument = MailFileSource(base, name, folder, grant.text("scope") == "personal")
                    }
                }
            }
            val invite = message.optJSONObject("calendarInvite")
            if (invite != null && grant.optBoolean("canSend")) {
                PageNote(invite.text("summary").ifEmpty { invite.text("title") })
                listOf("Accept" to "accept", "Tentative" to "tentative", "Decline" to "decline").forEach { (key, value) ->
                    PageButton(session.copy(key), actions.busy == null) {
                        actions.submit("calendar-rsvp", session.mail("mail.loadConversationError")) {
                            val body = JSONObject().put("messageId", message.id).put("response", value)
                                .put("folder", folder)
                            invite.text("uid").takeIf(String::isNotEmpty)?.let { body.put("inviteUid", it) }
                            session.post("$endpoint/calendar-rsvp", body)
                            actions.refresh()
                        }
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

    fun organise(action: String, target: String? = null) {
        actions.submit(action, session.mail("mail.loadConversationError")) {
            session.post(account.endpoint + "/threads/organise", mailThreadBody(thread, action, folder, target))
            if (action in setOf("archive", "trash", "move")) session.emit("back") else actions.refresh()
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
    // A held send can consume a provider draft. Reconcile it before attempting
    // to open the draft again, including after process death or rotation.
    val initial = readPage(store, actions.version) {
        val receipt = store.read()
        val seed = when {
            receipt.has("form") -> receipt.obj("form")
            segment(draftRoute).isNotEmpty() -> session.get(account.endpoint + "/drafts/" + segment(draftRoute))
            segment(thread).isNotEmpty() -> session.get(clientsQuery(account.endpoint + "/threads/" + segment(thread),
                mapOf("folder" to folder)))
            else -> JSONObject()
        }
        seed to receipt
    }
    if (initial.failed && initial.value == null) {
        NessieErrorState(session.mail("mail.draftUnavailable"), onRetry = actions::refresh)
        return
    }
    val (seed, receipt) = initial.value ?: run { NessieSpinner(label = session.copy("Loading…")); return }
    val messages = seed.rows("messages")
    val message = seed.optJSONObject("original") ?: messages.firstOrNull { it.id == reply } ?: messages.lastOrNull()
    val self = grant.text("address")
    val originalTo = recipients(message?.optJSONArray("to").mailRecipients()).filterNot { it.equals(self, true) }
    val from = message?.let { recipients(it.text("replyTo").ifEmpty { it.text("from") }).firstOrNull() }.orEmpty()
    val primary = from.takeIf { it.isNotBlank() && !it.equals(self, true) }
    val replyTo = if (mode == "replyAll") (listOfNotNull(primary) + originalTo).distinctBy { it.lowercase() }
        else listOfNotNull(primary ?: originalTo.firstOrNull())
    var to by remember(address) {
        mutableStateOf(receipt.optJSONObject("form")?.text("toText") ?: session.uri.getQueryParameter("to") ?: if (message != null && mode != "forward") {
            replyTo.joinToString(", ")
        } else seed.optJSONArray("to").mailRecipients())
    }
    var cc by remember(address) {
        val replyCc = recipients(message?.optJSONArray("cc").mailRecipients())
            .filterNot { candidate -> candidate.equals(self, true) || replyTo.any { it.equals(candidate, true) } }
        mutableStateOf(receipt.optJSONObject("form")?.text("ccText") ?: if (mode == "replyAll") replyCc.distinctBy { it.lowercase() }.joinToString(", ")
        else seed.optJSONArray("cc").mailRecipients())
    }
    var bcc by remember(address) { mutableStateOf(receipt.optJSONObject("form")?.text("bccText") ?: seed.optJSONArray("bcc").mailRecipients()) }
    var subject by remember(address) {
        mutableStateOf(receipt.optJSONObject("form")?.text("subject") ?: session.uri.getQueryParameter("subject") ?: (message?.text("subject")?.ifBlank { null } ?: seed.text("subject")).let {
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
        mutableStateOf(receipt.optJSONObject("form")?.text("body") ?: session.uri.getQueryParameter("body") ?: initialText)
    }
    var signature by remember(address) { mutableStateOf(seed.optBoolean("includeSignature", true)) }
    var rich by remember(address) { mutableStateOf(seed.text("format") != "plain") }
    var draftId by remember(address) { mutableStateOf(receipt.text("draftId").ifEmpty { seed.id.takeIf { draftRoute.isNotEmpty() }.orEmpty() }) }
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
    val ready = enabled && recipients(to).isNotEmpty() && body.isNotBlank()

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
        if (message != null) form.put("original", JSONObject().put("messageId", message.text("messageId")))
        return JSONObject().put("form", form).put("outgoing", outgoing)
            .put("createKey", createKey).put("draftId", draftId)
    }

    suspend fun releaseSend() {
        draftId = ""
        savedSnapshot = null
        createKey = UUID.randomUUID().toString()
        sendKey = UUID.randomUUID().toString()
        store.save(freeze())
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
        store.save(freeze())
        val result = if (current.isEmpty()) session.post(path, outgoing.put("idempotencyKey", createKey))
        else session.exchange("$path/${segment(current)}", "PATCH", outgoing).obj("data")
        if (current.isEmpty()) {
            check(result.id.isNotEmpty())
            draftId = result.id
            store.save(freeze())
        }
        savedSnapshot = snapshot
        return result
    }

    val snapshot = payload().toString()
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
    if (store.editFailed && enabled) NessieErrorState(session.mail("mail.draftUnavailable"),
        layout = NessieStateLayout.Inline, onRetry = { store.enqueueEdit(form) })
    LaunchedEffect(address, snapshot, pendingSend, sendId) {
        if (providerDraft && ready && snapshot != savedSnapshot) {
            delay(1_500)
            if (actions.busy == null) actions.submit("draft", session.mail("mail.draftUnavailable")) { save() }
        }
    }
    if (sendId.isNotEmpty()) {
        if (sendingStatus == "failed" || sendingStatus == "delivery_unknown") {
            NessieErrorState(session.copy("Delivery failed"), layout = NessieStateLayout.Inline, onRetry = actions::refresh)
        } else if (sendingStatus == "checking") {
            NessieErrorState(session.mail("compose.deliveryCheck"), onRetry = actions::refresh)
        } else PageNote(session.mail("compose.queued"))
        val expected = sendId
        LaunchedEffect(expected, actions.version) {
            while (sendId == expected) {
                val status = try {
                    val result = session.get("$MAIL_API/send-actions/" + segment(expected))
                    check(result.id == expected && result.text("source") == account.source &&
                        result.text("connectionId") == account.id)
                    if (sendId != expected) break
                    undoUntil = parseTime(result.text("sendAfter"))?.time ?: 0L
                    result.text("state")
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    sendingStatus = "checking"
                    break
                }
                sendingStatus = status
                when (status) {
                    "sent" -> {
                        try { store.clear(); session.emit("back") }
                        catch (cancelled: CancellationException) { throw cancelled }
                        catch (_: Exception) { sendingStatus = "checking" }
                        break
                    }
                    "cancelled", "draft", "undone" -> {
                        try { releaseSend() }
                        catch (cancelled: CancellationException) { throw cancelled }
                        catch (_: Exception) { sendingStatus = "checking" }
                        break
                    }
                    "failed", "delivery_unknown" -> break
                    "sending", "dispatching", "held", "updating", "ready" -> Unit
                    else -> { sendingStatus = "checking"; break }
                }
                delay(2_000)
            }
        }
        if (sendingStatus in setOf("held", "sending") && undoUntil > System.currentTimeMillis())
            PageButton(session.mail("compose.undoSend"), actions.busy == null) {
                actions.submit("undo", session.mail("compose.undoFailed")) {
                    session.post("$MAIL_API/send-actions/" + segment(expected) + "/undo", JSONObject())
                    if (sendId == expected) releaseSend()
                }
            }
        NessieListRow(subject, subtitle = to)
        PageNote(body)
        return
    }
    MailRecipientField(session, "To", to, enabled) { to = it }
    MailRecipientField(session, "Cc", cc, enabled) { cc = it }
    MailRecipientField(session, "Bcc", bcc, enabled) { bcc = it }
    NessiePageMargin {
        NessieTextField(subject, { subject = it }, session.mail("compose.subject"), enabled = enabled, maxLength = 500)
    }
    NessiePageMargin {
        NessieTextArea(body, { body = it }, session.mail("compose.message"), enabled = enabled)
    }
    val call by AgentCalls.current.collectAsState()
    if (enabled) {
        if (call == null) ChatDictationAction(session) { body = listOf(body, it).filter(String::isNotBlank).joinToString(" ") }
        NessieChipStrip {
            NessieChip(session.copy(if (rich) "Rich" else "Plain"), isSelected = rich, onClick = { rich = !rich })
            NessieChip(session.copy("Signature"), isSelected = signature, onClick = { signature = !signature })
            for ((label, token) in listOf("Bold" to "**", "Italic" to "*", "List" to "- ", "Quote" to "> ")) {
                NessieChip(session.copy(label), onClick = {
                    rich = true
                    body += if (token.endsWith(' ')) "\n$token" else " $token${session.copy("text")}$token"
                })
            }
        }
    }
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
        actions.submit("draft", session.mail("mail.draftUnavailable")) { save() }
    }
    val media = EmailMediaReview(session, if (pendingSend == null) body else "")
    val canSubmit = ready && media.allowed || pendingSend != null && actions.busy == null && sendId.isEmpty()
    if (pendingSend != null) PageNote(session.mail("compose.deliveryCheck"))
    PageButton(if (pendingSend == null) session.copy("Send") else session.copy("Try again"), canSubmit && grant.optBoolean("canSend")) {
        actions.submit("send", session.mail("mail.draftUnavailable")) {
            val retrying = pendingSend != null
            if (!retrying) media.validate(body)
            val outgoing = pendingSend ?: if (providerDraft) {
                val saved = save()
                val fingerprint = saved.text("contentFingerprint")
                check(draftId.isNotEmpty() && fingerprint.isNotEmpty())
                JSONObject().put("draftId", draftId).put("expectedFingerprint", fingerprint)
            } else payload().put("folder", folder).put("idempotencyKey", sendKey)
            val frozen = freeze(outgoing.put("holdMs", 15_000))
            pendingSend = outgoing
            store.save(frozen)
            val result = try {
                session.post(account.endpoint + "/send", outgoing)
            } catch (error: PageFailure) {
                val status = error.code.removePrefix("HTTP_").toIntOrNull()
                if (!retrying && status != null && status in 400..499 && status !in setOf(408, 429) &&
                    error.detail?.text("code") !in setOf("DELIVERY_UNKNOWN", "SEND_KEY_REUSED")) {
                    store.save(freeze())
                    pendingSend = null
                }
                throw error
            }
            undoUntil = parseTime(result.text("sendAfter"))?.time ?: 0L
            sendingStatus = result.text("status")
            when (sendingStatus) {
                "held", "sending" -> {
                    val action = result.text("actionId")
                    check(action.isNotEmpty())
                    store.save(frozen.put("actionId", action).put("status", sendingStatus).put("undoUntil", undoUntil))
                    sendId = action
                    pendingSend = null
                }
                "sent" -> { store.clear(); session.emit("back") }
                else -> error("Mail delivery could not be confirmed")
            }
        }
    }
}

private fun JSONArray?.mailRecipients(): String =
    (0 until (this?.length() ?: 0)).mapNotNull { index ->
        val item = this?.opt(index)
        when (item) {
            is String -> item
            is JSONObject -> item.text("email").ifEmpty { item.text("address") }
            else -> null
        }
    }.joinToString(", ")

private fun recipients(value: String): List<String> = value.split(',', ';')
    .map { it.trim().substringAfterLast('<').substringBefore('>') }.filter(String::isNotBlank)

private fun mailDraftName(account: AndroidMailAccount, address: String) = "mail/send/${account.endpoint}/$address"
