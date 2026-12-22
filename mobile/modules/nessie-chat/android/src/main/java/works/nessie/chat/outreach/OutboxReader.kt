package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Date
import java.util.UUID

private const val outboxReaderApi = "$clientMarketingApi/outbox"

@Composable
internal fun OutboxReader(
    session: PageSession,
    path: String,
    item: JSONObject,
    queuePath: String,
    filters: List<Pair<String, String>>,
    actions: PageActions,
) {
    fun label(key: String) = outreachCopy(session, key)
    val contentVersion = item.optInt("contentVersion", 1).coerceAtLeast(1)
    LaunchedEffect(path, contentVersion, item.optBoolean("seen")) {
        if (!item.optBoolean("seen")) {
            OutboxStore.markSeen(session.route, queuePath, item.id, contentVersion)
            runCatching { session.post("$path/seen", JSONObject()) }
        }
    }
    val message = item.obj("message")
    val revision = item.optInt("revision")
    val status = item.text("status")
    val email = item.text("channel") == "email"
    val editable = item.optBoolean("canChange") && status == "to_review"
    val addressable = editable && email && !item.isNull("requestId")
    val state = remember(path, editable) {
        if (editable) OutboxEdits.get(session.route, path, revision, message)
        else OutboxEdit(revision, message)
    }
    var baseRevision by state.baseRevision
    var original by state.original
    var draft by state.draft
    var pending by state.pending
    var note by state.note
    var every by remember(path) { mutableStateOf(false) }
    var action by remember(path, revision) { mutableStateOf("") }
    var confirmed by remember(path, revision) { mutableStateOf(false) }
    var date by remember(path) { mutableStateOf(Date(System.currentTimeMillis() + 3_600_000)) }
    val editSession = state.editSession
    val words = draft.outboxFields()
    val dirty = words != original
    val server = message.outboxFields()
    val endpoint = item.text("endpointId")
    val submittedWords = remember(pending, original, email, endpoint) {
        pending?.let { expectedOutboxFields(original, JSONObject(it.content).outboxFields(), email, endpoint) }
    }
    val normalized = expectedOutboxFields(original, words, email, endpoint)
    val update = outboxRefresh(baseRevision, revision, original, normalized, server, submittedWords)
    val latest by rememberUpdatedState(item)
    val conflict = update == OutboxRefresh.Conflict
    LaunchedEffect(revision, editable, update, actions.busy) {
        if (actions.busy != null) return@LaunchedEffect
        if (update == OutboxRefresh.Adopt || update == OutboxRefresh.Rebase) {
            if (pending != null && server == submittedWords) actions.clearError()
            if (update == OutboxRefresh.Adopt) draft = message
            original = server
            baseRevision = revision
            pending = null
        }
    }
    val senders = readPage(path to email, actions.version) {
        if (email) session.get("$clientMarketingApi/endpoints").rows("endpoints").filter {
            it.text("provider") == "email" && it.optBoolean("canReply")
        } else emptyList()
    }
    val requestId = segment(item.text("requestId"))
    val requestDetails = readPage(path to requestId, actions.version) {
        if (requestId.isNotEmpty() && !item.isNull("agent")) session.get("$outboxReaderApi/requests/$requestId")
        else JSONObject()
    }
    val others = ((requestDetails.value?.obj("counts")?.optInt("to_review") ?: 0) - 1).coerceAtLeast(0)
    val from = draft.text("senderEndpointId").ifEmpty { item.text("endpointId") }
    val canSend = if (email && !item.isNull("agent")) senders.value.orEmpty().any { it.id == from }
        else item.optBoolean("canSend")
    val recipient = item.obj("recipient")
    fun change(key: String, value: Any) {
        if (actions.busy == null) draft = JSONObject(draft.toString()).put(key, value)
    }
    NessiePageHeader(recipient.clientMarketingLabel(), subtitle = label(
        if (status == "sending") "b.notice.sending" else "b.views.$status",
    ))
    if (!item.optBoolean("canChange")) PageNote(label("b.notice.readOnly"))
    if (status == "scheduled") PageNote(outreachCopy(session, "b.notice.scheduledReadOnly",
        "when" to session.copy.date(item.obj("scheduled").text("at")), "by" to item.obj("scheduled").text("by")))
    if (!item.isNull("staleFollowupConversationId")) PageNote(label("b.followup.stale"))
    val conversation = item.text("staleFollowupConversationId").ifEmpty { item.obj("sent").text("conversationId") }
    if (conversation.isNotEmpty()) PageButton(label("b.notice.openConversation")) {
        session.open("/comms/conversations/${segment(conversation)}")
    }
    if (status == "sent" && email) {
        PageNote(label("b.tracking." + item.text("deliveryReport").ifEmpty { "sent" }))
        PageNote(if (item.text("firstOpenedAt").isNotEmpty()) outreachCopy(session, "b.tracking.loaded",
            "time" to session.copy.date(item.text("firstOpenedAt")))
        else label(if (item.optBoolean("pixelIssued")) "b.tracking.pending" else "b.tracking.off"))
    }
    if (conflict) {
        NessieErrorState(label("b.problem.conflict"))
        PageButton(label("b.history.reapply")) {
            original = server
            baseRevision = revision
            pending = null
        }
        PageButton(label("b.history.discard")) {
            draft = message
            original = server
            baseRevision = revision
            pending = null
        }
    }
    if (addressable && !conflict) {
        ClientMarketingChoice(label("b.brief.from"), from, senders.value.orEmpty().clientMarketingOptions()) {
            change("senderEndpointId", it)
        }
        ClientMarketingField(label("b.brief.to"), draft.text("to").ifEmpty { recipient.text("address") }, {
            change("to", it)
        })
        ClientMarketingField(label("b.brief.cc"), draft.text("cc"), { change("cc", it) })
    } else {
        NessieValueRow(label("b.brief.from"), item.text("from"))
        NessieValueRow(label("b.brief.to"), draft.text("to").ifEmpty { recipient.text("address") })
    }
    if (editable && !conflict) {
        if (email) ClientMarketingField(label("b.message.subject"), draft.text("subject"), { change("subject", it) })
        OutreachBodyEditor(session, label("b.message.body"), draft.text("body"), email) { change("body", it) }
        if (email) senders.value?.find { it.id == from }?.let { OutreachSignature(session, it) }
        if (email) OutreachEmailMedia(session, actions) { markup ->
            draft = JSONObject(draft.toString()).put("body",
                listOf(draft.text("body").trimEnd(), markup).filter(String::isNotEmpty).joinToString("\n\n"))
        }
        if (email && item.optBoolean("trackingAllowed", true)) {
            NessieSwitchRow(label("b.tracking.label"), draft.optBoolean("trackOpens", true), {
                change("trackOpens", it)
            })
        }
        if (!item.isNull("agentMessage")) PageButton(label("b.message.restore"), actions.busy == null) {
            draft = item.obj("agentMessage")
        }
    } else {
        if (email) PageNote(draft.text("subject"))
        PageNote(draft.text("body"))
    }
    val review = EmailMediaReview(session, if (email && editable) draft.text("body") else "")
    fun submit(kind: String) {
        val submitted = JSONObject(draft.toString())
        val initialRevision = baseRevision
        val expected = expectedOutboxFields(original, submitted.outboxFields(), email, endpoint)
        actions.submitRecovering(kind, { error ->
            when {
                error is PageFailure && error.code == "HTTP_409" -> label("b.problem.conflict")
                pending != null -> label("b.problem.checkSave")
                else -> session.copy("Could not complete this action. Try again.")
            }
        }) {
            if (kind in listOf("send", "schedule") && email) {
                review.validate(submitted.text("body"))
            }
            try {
                var current = item
                if (editable && dirty) {
                    val write = pending?.takeIf {
                        it.revision == initialRevision && it.content == submitted.toString()
                    } ?: OutboxWrite(initialRevision, submitted.toString(), UUID.randomUUID().toString()).also {
                        pending = it
                    }
                    current = session.exchange(path, "PATCH", clientMarketingBody(
                        "expectedRevision" to initialRevision, "message" to submitted,
                        "editSession" to editSession, "idempotencyKey" to write.idempotencyKey,
                    )).getJSONObject("data")
                    val remote = current.getJSONObject("message").outboxFields()
                    if (current.id != item.id || !current.optBoolean("canChange") ||
                        current.text("status") != "to_review" ||
                        !matchesOutboxWrite(initialRevision, current.getInt("revision"),
                            latest.optInt("revision"), expected, remote) ||
                        latest.optInt("revision") == initialRevision + 1 &&
                        latest.obj("message").outboxFields() != remote
                    ) {
                        action = ""
                        confirmed = false
                        throw PageFailure("HTTP_409")
                    }
                    baseRevision = current.getInt("revision")
                    draft = current.obj("message")
                    original = draft.outboxFields()
                    pending = null
                    OutboxStore.applyUpdated(session.route, queuePath, current, filters)
                }
                if (kind != "save") {
                    val input = clientMarketingBody("expectedRevision" to current.getInt("revision"))
                    if (kind in listOf("send", "schedule")) input.put("message", current.obj("message"))
                    if (kind == "schedule") input.put("sendAt", wireTime(date))
                    if (kind == "send-back") input.put("note", note.trim()).put("everyWaiting", every && others > 0)
                    val result = session.post("$path/$kind", input)
                    OutboxStore.applyUpdated(session.route, queuePath, result, filters)
                    if (kind in listOf("send", "schedule", "send-back", "skip")) {
                        OutboxEdits.forget(session.route, path)
                        val next = if (kind == "send-back" && every) null else
                            OutboxOrder.adjacent(session.route, queuePath, item.id)
                        session.open(if (next == null) queuePath else
                            queuePath.replaceFirst(outboxHome, "$outboxHome/${segment(next)}"))
                    }
                }
                action = ""
            } finally {
                actions.refresh()
            }
        }
    }
    if (item.optBoolean("canChange") && !conflict && revision == baseRevision) {
        val idle = actions.busy == null
        if (editable) {
            if (dirty) PageButton(label("t.variant.save"), idle) { submit("save") }
            val valid = draft.text("body").isNotBlank() && (!email || draft.text("subject").isNotBlank()) &&
                item.isNull("staleFollowupConversationId") && canSend && review.allowed
            PageButton(label(if (email) "b.actions.sendEmail" else "b.actions.sendSms"), idle && valid) {
                action = "send"; confirmed = true
            }
            PageButton(label("b.actions.schedule"), idle && valid) { action = "schedule" }
            PageButton(label("b.actions.skip"), idle) { action = "skip"; confirmed = true }
            if (!item.isNull("agent")) PageButton(label("b.actions.sendBack"), idle) { action = "send-back" }
        }
        if (status == "scheduled") PageButton(label("b.actions.unschedule"), idle) {
            action = "unschedule"; confirmed = true
        }
        if (status in listOf("with_agent", "skipped")) {
            PageButton(label(if (status == "skipped") "b.actions.restore" else "b.actions.takeBack"), idle) {
                action = "restore"; confirmed = true
            }
        }
        if (action == "schedule") {
            NessiePageMargin {
                LocalDateTimeRow(
                    session.copy,
                    label("b.schedule.when"),
                    date,
                    { date = it },
                    mode = NessieDateMode.DateTime,
                    min = Date(),
                )
            }
            PageButton(label("b.schedule.confirm"), idle && date.after(Date())) { confirmed = true }
        }
        if (action == "send-back") {
            ClientMarketingField(label("b.sendBack.note"), note, { note = it }, true)
            if (others > 0) NessieSwitchRow(outreachCopy(session,
                if (others == 1) "b.sendBack.every_one" else "b.sendBack.every_other", "count" to others),
                every, { every = it })
            PageButton(label("b.sendBack.submit"), idle && note.isNotBlank()) { confirmed = true }
        }
        if (confirmed && action.isNotEmpty()) {
            val button = label(when (action) {
                "send" -> if (email) "b.actions.sendEmail" else "b.actions.sendSms"
                "send-back" -> "b.sendBack.submit"
                else -> "b.actions.$action"
            })
            NessieConfirm(isPresented = true, title = button, confirmTitle = button,
                cancelTitle = label("r.actions.cancel"), onDismiss = { confirmed = false },
                onConfirm = { submit(action) })
        }
    }
    if (item.optInt("contentVersion") > 1 || status in listOf("scheduled", "sending", "sent")) {
        OutboxVersions(session, path, revision, actions)
    }
    if (item.text("reason").isNotBlank()) NessieSection(title = label("b.brief.title")) {
        PageNote(item.text("reason"))
        item.rows("findings").forEach { PageNote(it.text("text")) }
        for (evidence in item.rows("evidence")) {
            val link = evidence.text("href")
            if (link.startsWith("/") && !link.startsWith("//")) ClientMarketingLink(evidence.clientMarketingLabel(),
                evidence.text("detail")) { session.open(link) }
            else PageNote(evidence.clientMarketingLabel())
        }
    }
}

@Composable
private fun OutboxVersions(session: PageSession, path: String, revision: Int, actions: PageActions) {
    fun label(key: String) = outreachCopy(session, key)
    var open by remember(path) { mutableStateOf(false) }
    PageButton(label("b.history.title")) { open = !open }
    if (!open) return
    var before by remember(revision) { mutableStateOf("") }
    var older by remember(revision) { mutableStateOf(emptyList<JSONObject>()) }
    var version by remember(revision) { mutableIntStateOf(0) }
    val read = readPage(listOf(path, revision, before), actions.version) {
        session.get(clientMarketingQuery("$path/versions", "before" to before))
    }
    if (read.failed) NessieErrorState(session.copy("Could not load this message."), onRetry = actions::refresh)
    val versions = (older + read.value?.rows("versions").orEmpty()).distinctBy { it.optInt("version") }
    for (row in versions) {
        val number = row.optInt("version")
        ClientMarketingLink(outreachCopy(session, "b.history.version", "version" to number),
            row.text("authorName") + " · " + session.copy.date(row.text("savedAt"))) {
            version = if (version == number) 0 else number
        }
        if (version == number && version > 0) key(version) {
            val selected = readPage(path to version, actions.version) { session.get("$path/versions/$version") }
            if (selected.failed) {
                NessieErrorState(session.copy("Could not load this message."), onRetry = actions::refresh)
            }
            selected.value?.let { details ->
                for (field in listOf("to", "cc", "subject", "body")) {
                    if (details.text(field).isNotEmpty()) PageNote(details.text(field))
                }
            }
        }
    }
    val next = read.value?.optInt("nextBefore") ?: 0
    if (next > 0 && next.toString() != before) PageButton(label("b.history.older")) {
        older = versions
        before = next.toString()
    }
}
