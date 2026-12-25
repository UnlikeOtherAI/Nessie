package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*
import java.text.DateFormat

internal fun PageSession.delivery(key: String, vararg fields: Pair<String, Any?>) = finance("financeNativeDelivery.$key", *fields)

private class DeliverySource(
    val session: PageSession, val document: NumberedDocument, val artifact: JSONObject,
) {
    private val path = "$FINANCE_API/native/preparations/${document.id}/email"
    private val query = mapOf("ledgerId" to document.ledger, "documentKind" to document.kind)
    private val address = clientsQuery(path, query + ("artifactId" to artifact.text("artifactId")))

    suspend fun read() = session.get(address).also(::verify)

    suspend fun request(message: JSONObject?): JSONObject {
        val data = if (message != null) session.post(address, message)
        else session.post(clientsQuery("$path/record", query), JSONObject().put("artifactId", artifact.text("artifactId")))
        verify(data)
        return data
    }

    private fun verify(data: JSONObject) {
        val rows = data.rows("senders")
        require(session.active() && data.text("ledgerId") == document.ledger && data.text("documentId") == document.id &&
            data.text("artifactId") == artifact.text("artifactId") && data.text("number") == document.number &&
            data.text("filename").isNotEmpty() && rows.size == data.getJSONArray("senders").length() && rows.size <= 100 &&
            rows.map { it.id }.distinct().size == rows.size && rows.all { financeId(it.id) && it.text("address").isNotEmpty() } &&
            data.has("blocked") && data.has("attempt") && (data.isNull("attempt") ||
                data.obj("attempt").text("state") in setOf("ready", "sending", "unknown", "accepted", "recorded")))
    }

    fun envelope(data: JSONObject, sender: String, message: String): JSONObject? {
        val attempt = data.optJSONObject("attempt")
        val id = attempt?.text("senderId") ?: sender
        val recipient = data.text("recipient")
        val subject = attempt?.text("subject") ?: document.number
        val body = (attempt?.text("body") ?: message).trim()
        val mailbox = data.rows("senders").firstOrNull { it.id == id } ?: return null
        if (!data.isNull("blocked") || recipient.isEmpty() || body.length !in 1..4000 || subject.length !in 1..500 ||
            subject.any { it == '\r' || it == '\n' } || (attempt != null && (!attempt.optBoolean("canRetry") ||
                attempt.text("state") != "ready" || mailbox.text("address") != attempt.text("from") ||
                recipient != attempt.text("to")))) return null
        return JSONObject().put("senderId", id).put("sender", mailbox.text("address")).put("recipient", recipient)
            .put("subject", subject).put("body", body).put("pdfSha256", artifact.text("sha256"))
    }
}

@Composable
internal fun PreparationDelivery(
    session: PageSession, document: NumberedDocument, artifact: JSONObject, current: () -> Boolean, refresh: () -> Unit,
) {
    val source = DeliverySource(session, document, artifact)
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    var showing by remember { mutableStateOf(false) }
    var sender by remember { mutableStateOf("") }
    var text by remember { mutableStateOf(session.delivery("defaultBody", "number" to document.number)) }
    var reviewed by remember { mutableStateOf<JSONObject?>(null) }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    fun title(key: String) = session.delivery(key)
    if (!showing) {
        NessiePageMargin { NessieButton(title("open"), { if (current()) showing = true }) }
        return
    }
    FinanceRead(session, actions, source::read) { status, valid ->
        val attempt = status.optJSONObject("attempt")
        val state = attempt?.text("state").orEmpty()
        val blocked = status.text("blocked")
        val review = source.envelope(status, sender, text)
        val exact = review?.financeSame(reviewed) == true
        val display = if (exact) reviewed else attempt
        val senders = status.rows("senders")
        fun request(value: JSONObject?) {
            if (!current() || !valid() || busy || failed || (value != null && !value.financeSame(reviewed))) return
            busy = true
            scope.launch {
                try {
                    val result = source.request(value)
                    if (valid() && current()) {
                        if (result.obj("attempt").text("state") == "recorded") refresh() else actions.refresh()
                    }
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { failed = true }
                finally { busy = false; reviewed = null }
            }
        }
        FinanceUnsaved(attempt == null && (sender.isNotEmpty() ||
            text != session.delivery("defaultBody", "number" to document.number)))
        NessieSection(title = title("title")) {
            if (failed) NessieNotice(title("failed"), tone = NessieTone.Warning)
            if (busy) NessieSpinner(label = title("working"))
            if (state.isNotEmpty()) NessieNotice(title("state.$state"))
            if (blocked.isNotEmpty() && (attempt == null || state == "ready")) NessieNotice(title("blocked.$blocked"))
            if (display != null) DeliveryEnvelope(session, display, status.text("filename"))
            if (blocked.isEmpty() && ((attempt == null && senders.isEmpty()) ||
                    (state == "ready" && attempt?.optBoolean("canRetry") != true))) {
                NessieNotice(title(if (attempt == null) "noMailboxes" else "retryUnavailable"))
                NessieButton(title("openMail"), { if (valid() && current()) session.open("/mail") }, enabled = !busy)
            } else if (attempt == null && blocked.isEmpty() && !exact) {
                NessieFormField(title("from"), isRequired = true) {
                    val choice = title("chooseMailbox")
                    NessieSelect(choice, sender, { sender = it }, listOf(NessieOption("", choice)) +
                        senders.map { NessieOption(it.id, it.text("address")) }, enabled = !busy)
                }
                NessieValueRow(title("to"), status.text("recipient"))
                NessieValueRow(title("subject"), document.number)
                NessieValueRow(title("attachment"), status.text("filename"))
                NessieTextArea(text, { if (!busy) text = it }, title("message"), enabled = !busy)
            }
            when {
                failed || state in setOf("sending", "unknown") -> NessieButton(title("check"), {
                    failed = false; reviewed = null; actions.refresh()
                }, enabled = !busy)
                state == "accepted" -> NessieButton(title("record"), { request(null) }, enabled = !busy)
                exact -> {
                    NessieButton(title("back"), { reviewed = null }, enabled = !busy)
                    NessieButton(title(if (state == "ready") "retry" else "send"), { request(review) },
                        variant = NessieButtonVariant.Primary, enabled = !busy)
                }
                review != null -> NessieButton(title("review"), {
                    if (valid() && current()) reviewed = review
                }, enabled = !busy)
            }
        }
    }
    NessiePageMargin { NessieButton(title("close"), { showing = false; reviewed = null }, enabled = !busy) }
}

@Composable
private fun DeliveryEnvelope(session: PageSession, message: JSONObject, filename: String, observed: String = "") {
    val attempt = message.isNull("sender")
    NessieValueRow(session.delivery("from"), message.text(if (attempt) "from" else "sender"))
    NessieValueRow(session.delivery("to"), message.text(if (attempt) "to" else "recipient"))
    NessieValueRow(session.delivery("subject"), message.text("subject"))
    if (filename.isNotEmpty()) NessieValueRow(session.delivery("attachment"), filename)
    NessieValueRow(session.delivery("message"), message.text("body"))
    parseTime(observed.ifEmpty { message.text("observedAt") })?.let { date ->
        val format = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, session.copy.locale)
        NessieValueRow(session.delivery("acceptedAt"), format.format(date))
    }
}

@Composable
internal fun DeliveryProposals(
    session: PageSession, books: FinanceBooks, document: NumberedDocument, current: () -> Boolean, refresh: () -> Unit,
) {
    val target = session.uri.getQueryParameter("mailProposal")?.lowercase()
    val path = "native/preparations/${document.id}/email/proposals?documentKind=${document.kind}"
    fun accepts(row: JSONObject): Boolean {
        val selection = row.draftAt("review.selection")
        return row.text("operation") == "finance.native." + document.kind + ".email.send" &&
            selection.text("ledgerId") == document.ledger && selection.text("documentId") == document.id &&
            selection.text("documentKind") == document.kind && row.draftAt("review.message").text("subject").isNotEmpty()
    }
    fun exact(row: JSONObject) = document.files.firstOrNull {
        it.text("artifactId") == row.draftAt("review.selection").text("artifactId") &&
            it.text("sha256") == row.draftAt("review.message").text("pdfSha256")
    }
    FinanceProposalFeed(session, path, session.delivery("title"), target, current, refresh, ::accepts, { row ->
        !document.issued && books.allows(document.kind, "create") && exact(row)?.text("renderVersion") == FINANCE_RENDER_VERSION
    }, { row -> row.draftAt("review.message").text("subject") }, { id ->
        session.open(books.entities.path(clientsQuery(requireNotNull(session.uri.encodedPath), mapOf("mailProposal" to id))))
    }, mail = true, refusal = { session.delivery("failed") }) { row, valid ->
        NessieSection(title = session.delivery("title")) {
            DeliveryEnvelope(session, row.draftAt("review.message"), "", row.obj("receipt").text("observedAt"))
        }
        exact(row)?.let { file ->
            val artifact = FinanceArtifact(document.ledger, document.kind, document.id, "pdf", exact = file)
            ArtifactDownload(session, session.delivery("attachment"), document.number + ".pdf", artifact, valid)
        }
    }
}
