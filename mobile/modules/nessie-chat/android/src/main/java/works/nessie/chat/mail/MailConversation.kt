package works.nessie.chat

import android.text.Html
import androidx.compose.runtime.*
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
    val endpoint = account.endpoint + "/threads/" + segment(thread)
    val path = clientsQuery(endpoint, mapOf("folder" to folder))
    val read = readPage(path, actions.version) { session.get(path) }
    var marked by remember(path) { mutableStateOf(false) }
    var moving by remember(path) { mutableStateOf(false) }
    val data = read.value
    val messages = data?.rows("messages").orEmpty()
    val saveFile = rememberMailFileSaver(session, actions)
    LaunchedEffect(path, data) {
        if (!marked && messages.isNotEmpty()) {
            marked = true
            try {
                session.post("$endpoint/read", JSONObject().put("folder", folder)
                    .put("messageIds", JSONArray(messages.map { it.id }.filter(String::isNotEmpty).distinct().take(200))))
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
    PageNote(data.text("subject").ifEmpty { session.mail("mail.noSubject") })
    messages.forEach { message ->
        NessieSection {
            PageNote(message.text("from"))
            PageNote(session.copy.date(message.text("receivedAt")))
            val raw = message.text("body")
            PageNote(if (message.text("bodyFormat") == "html") Html.fromHtml(raw, Html.FROM_HTML_MODE_LEGACY).toString() else raw)
            message.rows("attachments").forEachIndexed { index, file ->
                val name = file.text("filename").ifEmpty { file.text("name") }
                val url = file.text("downloadPath").ifEmpty {
                    val id = segment(message.id)
                    if (id.isEmpty()) "" else clientsQuery("$endpoint/messages/$id/attachments/$index",
                        mapOf("folder" to folder))
                }
                if (url.startsWith("$endpoint/messages/") && name.isNotEmpty()) {
                    PageButton(name, actions.busy == null) {
                        saveFile(url, name)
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
    val initial = readPage(address, actions.version) {
        when {
            segment(draftRoute).isNotEmpty() -> session.get(account.endpoint + "/drafts/" + segment(draftRoute))
            segment(thread).isNotEmpty() -> session.get(clientsQuery(account.endpoint + "/threads/" + segment(thread),
                mapOf("folder" to folder)))
            else -> JSONObject()
        }
    }
    if (initial.failed) {
        NessieErrorState(session.mail("mail.draftUnavailable"), onRetry = actions::refresh)
        return
    }
    val seed = initial.value ?: return
    val messages = seed.rows("messages")
    val message = messages.firstOrNull { it.id == reply } ?: messages.lastOrNull()
    val self = grant.text("address")
    val originalTo = recipients(message?.optJSONArray("to").mailRecipients()).filterNot { it.equals(self, true) }
    val from = message?.let { recipients(it.text("replyTo").ifEmpty { it.text("from") }).firstOrNull() }.orEmpty()
    val primary = from.takeIf { it.isNotBlank() && !it.equals(self, true) }
    val replyTo = if (mode == "replyAll") (listOfNotNull(primary) + originalTo).distinctBy { it.lowercase() }
        else listOfNotNull(primary ?: originalTo.firstOrNull())
    var to by remember(address) {
        mutableStateOf(session.uri.getQueryParameter("to") ?: if (message != null && mode != "forward") {
            replyTo.joinToString(", ")
        } else seed.optJSONArray("to").mailRecipients())
    }
    var cc by remember(address) {
        val replyCc = recipients(message?.optJSONArray("cc").mailRecipients())
            .filterNot { candidate -> candidate.equals(self, true) || replyTo.any { it.equals(candidate, true) } }
        mutableStateOf(if (mode == "replyAll") replyCc.distinctBy { it.lowercase() }.joinToString(", ")
        else seed.optJSONArray("cc").mailRecipients())
    }
    var bcc by remember(address) { mutableStateOf(seed.optJSONArray("bcc").mailRecipients()) }
    var subject by remember(address) {
        mutableStateOf(session.uri.getQueryParameter("subject") ?: seed.text("subject").let {
            when {
                message == null || it.isEmpty() -> it
                mode == "forward" -> if (it.startsWith("Fwd:", true)) it else "Fwd: $it"
                else -> if (it.startsWith("Re:", true)) it else "Re: $it"
            }
        })
    }
    var body by remember(address) { mutableStateOf(session.uri.getQueryParameter("body") ?: if (message == null) seed.text("body") else "") }
    var draftId by remember(address) { mutableStateOf(seed.id.takeIf { draftRoute.isNotEmpty() }.orEmpty()) }
    val createKey = remember(address) { UUID.randomUUID().toString() }
    val sendKey = remember(address) { UUID.randomUUID().toString() }
    var sendId by remember(address) { mutableStateOf("") }
    var sendingStatus by remember(address) { mutableStateOf("") }
    var pendingSend by remember(address) { mutableStateOf<JSONObject?>(null) }
    var savedSnapshot by remember(address) { mutableStateOf<String?>(null) }
    val providerDraft = account.source in setOf("gmail", "microsoft")
    var attachments by remember(address) { mutableStateOf(seed.rows("attachments")) }
    val pickFile = rememberMailFilePicker(session, actions) { file ->
        if (file.id.isNotEmpty()) attachments = attachments + file
    }
    val enabled = actions.busy == null && sendId.isEmpty() && pendingSend == null
    val ready = enabled && recipients(to).isNotEmpty() && body.isNotBlank()

    fun payload(): JSONObject = JSONObject().put("to", JSONArray(recipients(to)))
        .put("cc", JSONArray(recipients(cc))).put("bcc", JSONArray(recipients(bcc)))
        .put("subject", subject).put("body", body.trim()).put("format", "plain").put("includeSignature", true)
        .put("attachmentIds", JSONArray(attachments.map { it.id }.filter(String::isNotEmpty)))
        .apply {
            if (message != null && mode != "forward") {
                put("providerThreadId", thread)
                message.text("messageId").takeIf(String::isNotEmpty)?.let { put("inReplyTo", it) }
            }
        }

    suspend fun save(): JSONObject {
        val outgoing = payload()
        val snapshot = outgoing.toString()
        val current = draftId
        val path = account.endpoint + "/drafts"
        val result = if (current.isEmpty()) session.post(path, outgoing.put("idempotencyKey", createKey))
        else session.exchange("$path/${segment(current)}", "PATCH", outgoing).obj("data")
        if (current.isEmpty()) {
            check(result.id.isNotEmpty())
            draftId = result.id
        }
        savedSnapshot = snapshot
        return result
    }

    val snapshot = payload().toString()
    LaunchedEffect(address, snapshot, pendingSend, sendId) {
        if (providerDraft && ready && snapshot != savedSnapshot) {
            delay(1_500)
            if (actions.busy == null) actions.submit("draft", session.mail("mail.draftUnavailable")) { save() }
        }
    }
    if (sendId.isNotEmpty()) {
        PageNote(session.copy(if (sendingStatus == "held") "Undo" else "Sending…"))
        val expected = sendId
        LaunchedEffect(expected, actions.version) {
            while (sendId == expected) {
                val status = try {
                    session.get("$MAIL_API/send-actions/" + segment(expected)).text("state")
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    ""
                }
                if (status.isNotEmpty()) sendingStatus = status
                when (status) {
                    "sent" -> { session.emit("back"); break }
                    "failed", "cancelled", "undone" -> { sendId = ""; break }
                }
                delay(2_000)
            }
        }
        if (sendingStatus == "held") PageButton(session.copy("Undo"), actions.busy == null) {
            actions.submit("undo", session.mail("mail.draftUnavailable")) {
                session.post("$MAIL_API/send-actions/" + segment(sendId) + "/undo", JSONObject())
                sendId = ""
            }
        }
    }
    NessieTextField(to, { to = it }, session.copy("To"), enabled = enabled)
    NessieTextField(cc, { cc = it }, session.copy("Cc"), enabled = enabled)
    NessieTextField(bcc, { bcc = it }, session.copy("Bcc"), enabled = enabled)
    NessieTextField(subject, { subject = it }, session.mail("compose.subject"), enabled = enabled)
    NessieTextArea(body, { body = it }, session.mail("compose.message"), enabled = enabled)
    if (savedSnapshot == snapshot) PageNote(session.copy("Draft saved"))
    attachments.forEach { file ->
        NessieListRow(file.text("filename").ifEmpty { file.text("name") }, onClick = {
            if (enabled) attachments = attachments.filter { it.id != file.id }
        })
    }
    PageButton(session.mail("addAttachment"), enabled, pickFile)
    if (providerDraft) PageButton(session.copy("Save"), ready) {
        actions.submit("draft", session.mail("mail.draftUnavailable")) { save() }
    }
    val canSubmit = ready || pendingSend != null && actions.busy == null && sendId.isEmpty()
    PageButton(session.copy("Send"), canSubmit && grant.optBoolean("canSend")) {
        actions.submit("send", session.mail("mail.draftUnavailable")) {
            val retrying = pendingSend != null
            val outgoing = pendingSend ?: if (providerDraft) {
                val saved = save()
                val fingerprint = saved.text("contentFingerprint")
                check(draftId.isNotEmpty() && fingerprint.isNotEmpty())
                JSONObject().put("draftId", draftId).put("expectedFingerprint", fingerprint)
            } else payload().put("folder", folder).put("idempotencyKey", sendKey)
            pendingSend = outgoing.put("holdMs", 15_000)
            val result = try {
                session.post(account.endpoint + "/send", outgoing)
            } catch (error: PageFailure) {
                val status = error.code.removePrefix("HTTP_").toIntOrNull()
                if (!retrying && status != null && status in 400..499 &&
                    error.detail?.text("code") !in setOf("DELIVERY_UNKNOWN", "SEND_KEY_REUSED")) pendingSend = null
                throw error
            }
            pendingSend = null
            sendingStatus = result.text("status")
            when (sendingStatus) {
                "held", "sending" -> {
                    sendId = result.text("actionId")
                    check(sendId.isNotEmpty())
                }
                "failed" -> error("Mail delivery failed")
                else -> session.emit("back")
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
