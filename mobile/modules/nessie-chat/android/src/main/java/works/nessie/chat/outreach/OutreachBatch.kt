package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Date

@Composable
internal fun OutreachBatch(
    session: PageSession,
    path: String,
    batch: JSONObject,
    rights: OutreachRights,
    actions: PageActions,
) {
    fun label(key: String) = outreachCopy(session, key)
    val status = batch.text("status")
    val sender = rights.endpoints.firstOrNull { it.id == batch.obj("endpoint").id }
    val writer = rights.admin || sender?.optBoolean("canManage") == true
    val canReply = sender?.optBoolean("canReply") == true
    val sendable = sender != null && canReply && sender.text("status") == "active" &&
        (status != "proposed" || sender.optBoolean("canManage")) &&
        (sender.isNull("whatsAppTemplateSender") || sender.optBoolean("whatsAppTemplateSender"))
    val draft = status in listOf("draft", "proposed")
    var editing by remember(path) { mutableStateOf(false) }
    var review by remember(path, batch.optInt("revision")) { mutableStateOf<JSONObject?>(null) }
    var reviewedRevision by remember(path) { mutableIntStateOf(-1) }
    var confirmation by remember(path) { mutableStateOf("") }
    NessiePageHeader(batch.clientMarketingLabel(), subtitle = label("r.status.$status"))
    NessieSection(title = label("r.setup.title")) {
        sender?.let { NessieValueRow(label("r.setup.channel"), it.clientMarketingLabel()) }
        NessieValueRow(label("r.purpose.label"), label("r.purpose." + batch.text("purpose")))
        val scheduled = session.copy.date(batch.text("scheduledFor"))
        NessieValueRow(label("r.setup.when"), scheduled.ifEmpty { label("r.setup.whenNow") })
    }
    if (batch.text("subject").isNotEmpty()) PageNote(batch.text("subject"))
    if (batch.text("body").isNotEmpty()) PageNote(batch.text("body"))
    if (batch.text("templateId").isNotEmpty()) PageButton(label("r.message.template")) {
        session.open("$outreachHome/templates/${segment(batch.text("templateId"))}")
    }
    if ((writer || canReply) && draft) {
        if (writer) PageButton(label("t.grid.edit"), actions.busy == null) { editing = !editing; review = null }
        if (editing && writer) OutreachBatchEditor(session, path, batch, rights, actions) {
            editing = false
            actions.refresh()
        }
        if (!editing) PageButton(label("r.setup.review"), actions.busy == null) {
            review = null
            actions.submit("review", label("r.batch.notFound")) {
                require(session.get(path).text("status") in listOf("draft", "proposed"))
                var result = session.post("$path/review", clientMarketingBody("restart" to true))
                var attempts = 0
                while (result.isNull("preview") && attempts++ < 120) {
                    require(result.obj("batch").text("status") in listOf("draft", "proposed"))
                    delay(250)
                    result = session.post("$path/review", JSONObject())
                }
                val preview = result.getJSONObject("preview")
                val latest = result.getJSONObject("batch")
                require(preview.text("batchId") == batch.id && latest.id == batch.id)
                reviewedRevision = latest.getInt("revision")
                review = preview
            }
        }
    }
    review?.let { preview ->
        val count = preview.optInt("recipients")
        NessieSection(title = label("r.review.title")) {
            NessieValueRow(label("r.recipients.title"), count.toString())
            val skipped = preview.obj("skipped")
            for (reason in skipped.keys()) if (skipped.optInt(reason) > 0) {
                NessieValueRow(label("c.skipped.$reason"), skipped.optInt(reason).toString())
            }
            for (language in preview.rows("languages")) {
                PageNote(outreachCopy(session, "c.languageRow", "language" to language.text("language"),
                    "count" to language.optInt("recipients")))
                val sample = language.obj("sample")
                PageNote(sample.text("subject"))
                PageNote(sample.text("body").ifEmpty { label("c.noSample") })
            }
            val estimate = preview.obj("estimate")
            if (estimate.has("credits")) NessieValueRow(label("c.cost"),
                "${estimate.optString("credits")} ${estimate.text("currency")}".trim())
        }
        val sendLabel = outreachCopy(session, if (preview.text("scheduledFor").isEmpty()) "r.review.confirm"
            else "r.review.confirmScheduled", "count" to count)
        PageButton(sendLabel, sendable && count > 0 && actions.busy == null) { confirmation = "send" }
    }
    if (batch.optBoolean("cancelRequested")) PageNote(label("r.delivery.stopping"))
    else if ((writer || canReply) && status in listOf("draft", "proposed", "approved", "paused", "sending")) {
        PageButton(label("r.actions.cancelBatch"), actions.busy == null) { confirmation = "cancel" }
    }
    if (status == "paused") {
        val paused = batch.obj("paused")
        val reason = paused.text("reason")
        if (reason.isNotEmpty()) PageNote(outreachCopy(session, "r.delivery.paused.$reason",
            "when" to session.copy.date(paused.text("until"))))
        if (reason == "senderUnavailable" && sender != null) PageButton(label("r.delivery.openChannel")) {
            session.open("/comms/accounts/${segment(sender.id)}")
        }
        if (sendable && reason in listOf("credits", "authorization")) {
            PageButton(label("r.delivery.resume"), actions.busy == null) { confirmation = "resume" }
        }
    }
    if (!draft) {
        val counts = batch.obj("counts")
        for (state in listOf("sent", "skipped", "unknown", "failed", "replied")) {
            val count = counts.optInt(state)
            if (count > 0) PageNote(outreachCopy(session, "r.delivery.tally.$state", "count" to count))
        }
        if (counts.optInt("unknown") > 0) PageNote(label("r.delivery.unknownExplained"))
        OutreachBatchRecipients(session, path, actions)
    }
    LaunchedEffect(path, status) {
        while (status in listOf("approved", "sending")) {
            delay(if (status == "sending") 4_000 else 15_000)
            if (actions.busy == null) actions.refresh()
        }
    }
    if (confirmation.isNotEmpty()) {
        val action = confirmation
        val button = when (action) {
            "send" -> outreachCopy(session, "r.review.confirm", "count" to review?.optInt("recipients"))
            "cancel" -> label("r.actions.cancelBatch")
            else -> label("r.delivery.resume")
        }
        NessieConfirm(
            isPresented = true, title = button, confirmTitle = button, cancelTitle = label("r.actions.cancel"),
            message = label(if (action == "send") "r.review.irreversible" else "r.cancel.body"),
            onDismiss = { confirmation = "" },
            onConfirm = {
                val revision = reviewedRevision
                review = null
                actions.submit(action, label("r.batch.notFound")) {
                    session.post("$path/$action", if (action == "send")
                        clientMarketingBody("expectedRevision" to revision) else JSONObject())
                    actions.refresh()
                }
            },
        )
    }
}

@Composable
internal fun OutreachBatchEditor(
    session: PageSession,
    path: String,
    batch: JSONObject,
    rights: OutreachRights,
    actions: PageActions,
    saved: (JSONObject) -> Unit,
) {
    fun label(key: String) = outreachCopy(session, key)
    val new = batch.id.isEmpty()
    var name by remember(path) { mutableStateOf(batch.text("name")) }
    var endpoint by remember(path) { mutableStateOf(batch.obj("endpoint").id) }
    var list by remember(path) { mutableStateOf(batch.obj("audience").text("listId")
        .ifEmpty { session.uri.getQueryParameter("list").orEmpty() }) }
    var purpose by remember(path) { mutableStateOf(batch.text("purpose").ifEmpty { "marketing" }) }
    var language by remember(path) { mutableStateOf(batch.text("sourceLanguage").ifEmpty { session.copy.locale.language }) }
    var template by remember(path) { mutableStateOf(batch.text("templateId")) }
    var subject by remember(path) { mutableStateOf(batch.text("subject")) }
    var body by remember(path) { mutableStateOf(batch.text("body")) }
    var translate by remember(path) { mutableStateOf(batch.optBoolean("translate")) }
    var schedule by remember(path) { mutableStateOf(batch.text("scheduledFor").isNotEmpty()) }
    var date by remember(path) { mutableStateOf(parseTime(batch.text("scheduledFor"))
        ?: Date(System.currentTimeMillis() + 3_600_000)) }
    var fields by remember(path) {
        val existing = batch.obj("fields")
        mutableStateOf(existing.keys().asSequence().associateWith { existing.text(it) })
    }
    val options = readPage(path to "editor", actions.version) {
        session.get("$clientMarketingApi/contact-lists").rows("lists") to
            session.get("$outreachApi/templates").rows("templates")
    }
    if (options.failed) NessieErrorState(label("r.batch.notFound"), onRetry = actions::refresh)
    val (lists, templates) = options.value ?: return
    val channel = rights.endpoints.firstOrNull { it.id == endpoint }?.text("provider").orEmpty()
    ClientMarketingField(label("r.new.name"), name, { name = it.take(120) })
    if (new) ClientMarketingChoice(label("r.new.channel"), endpoint, rights.writers.clientMarketingOptions()) {
        endpoint = it
        template = ""
    }
    if (new || batch.obj("audience").text("kind") == "list") {
        ClientMarketingChoice(label("r.new.list"), list, lists.clientMarketingOptions()) { list = it }
    }
    ClientMarketingChoice(label("r.purpose.label"), purpose, listOf("marketing", "service").map {
        it to label("r.purpose.$it")
    }) { purpose = it; template = "" }
    ClientMarketingChoice(label("r.setup.sourceLanguage"), language, outreachLanguages()) { language = it }
    val usable = templates.filter { it.text("purpose") == purpose && it.rows("variants").any { variant ->
        variant.text("channel") == channel && (channel != "whatsapp" || variant.text("approvalState") == "approved")
    } }
    ClientMarketingChoice(label("r.message.template"), template,
        (if (channel == "whatsapp") emptyList() else listOf("" to label("r.message.ownWords"))) +
            usable.clientMarketingOptions()) { template = it }
    if (template.isEmpty() && channel != "whatsapp") {
        if (channel == "email") ClientMarketingField(label("r.message.subject"), subject, { subject = it })
        OutreachBodyEditor(session, label("r.message.body"), body, channel == "email") { body = it }
        if (channel == "email") OutreachEmailMedia(session, actions) {
            body = listOf(body.trimEnd(), it).filter(String::isNotEmpty).joinToString("\n\n")
        }
    }
    if (channel == "email") rights.endpoints.find { it.id == endpoint }?.let { OutreachSignature(session, it) }
    val selected = usable.firstOrNull { it.id == template }
    val placeholders = if (selected != null) {
        selected.rows("mergeFields").filter { it.text("source") == "custom" }.map { it.text("key") }
    } else Regex("""\{\{\s*([a-z][a-z0-9_]{0,39})\s*\}\}""").findAll("$subject\n$body")
        .map { it.groupValues[1] }.filter { it !in listOf("name", "first_name") }.distinct().toList()
    placeholders.forEach { field ->
        ClientMarketingField(field, fields[field].orEmpty(), { fields = fields + (field to it) })
    }
    if (channel != "whatsapp") NessieSwitchRow(label("r.setup.translate"), translate, { translate = it })
    NessieSwitchRow(label("r.setup.whenLater"), schedule, { schedule = it })
    if (schedule) NessiePageMargin {
        LocalDateTimeRow(session.copy, label("r.setup.whenAt"), date, { date = it }, mode = NessieDateMode.DateTime,
            min = Date())
    }
    val hasWording = selected != null || channel != "whatsapp" && body.isNotBlank() &&
        (channel != "email" || subject.isNotBlank())
    val valid = name.isNotBlank() && endpoint.isNotEmpty() && (!new || list.isNotEmpty()) &&
        hasWording && (!schedule || date.after(Date()))
    PageButton(label(if (new) "r.new.create" else "t.variant.save"), valid && actions.busy == null) {
        val input = clientMarketingBody("name" to name.trim(), "purpose" to purpose, "sourceLanguage" to language,
            "translate" to (channel != "whatsapp" && translate), "fields" to JSONObject(fields.filterKeys {
                it in placeholders
            }), "scheduledFor" to if (schedule) wireTime(date) else null)
        if (new) input.put("endpointId", endpoint) else input.put("expectedRevision", batch.optInt("revision"))
        if (list.isNotEmpty()) input.put("audience", clientMarketingBody("kind" to "list", "listId" to list))
        if (template.isNotEmpty()) input.put("templateId", template)
        else {
            if (!new) input.put("templateId", JSONObject.NULL)
            input.put("body", body)
            if (channel == "email") input.put("subject", subject)
        }
        actions.submit("save", label("r.batch.notFound")) {
            val result = session.exchange(path, if (new) "POST" else "PATCH", input).getJSONObject("data")
            require(result.id.isNotEmpty())
            saved(result)
        }
    }
}

@Composable
private fun OutreachBatchRecipients(session: PageSession, path: String, actions: PageActions) {
    fun label(key: String) = outreachCopy(session, key)
    var filter by remember(path) { mutableStateOf("all") }
    var search by remember(path) { mutableStateOf("") }
    var query by remember(path) { mutableStateOf("") }
    var cursor by remember(path, filter, query, actions.version) { mutableStateOf("") }
    var earlier by remember(path, filter, query, actions.version) { mutableStateOf(emptyList<JSONObject>()) }
    val read = readPage(listOf(path, filter, cursor, query), actions.version) {
        session.get(clientMarketingQuery("$path/recipients", "state" to filter.takeUnless { it == "all" }.orEmpty(),
            "cursor" to cursor, "q" to query))
    }
    ClientMarketingChoice(label("r.recipients.filterLabel"), filter,
        listOf("all", "pending", "sent", "failed", "skipped", "unknown").map {
            it to label("r.recipients.filters.$it")
        }) { filter = it }
    ClientMarketingField(label("r.recipients.search"), search, { search = it.take(200) })
    PageButton(label("r.recipients.search")) { query = search.trim() }
    if (read.failed) NessieErrorState(label("r.batch.notFound"), onRetry = actions::refresh)
    val rows = (earlier + read.value?.rows("rows").orEmpty()).distinctBy { it.id }
    if (read.value != null && rows.isEmpty()) NessieEmptyState(label("r.recipients.empty"))
    for (row in rows) NessieValueRow(row.clientMarketingLabel(), label("r.recipientStates." + row.text("state")))
    val next = read.value?.obj("meta")?.text("nextCursor").orEmpty()
    if (next.isNotEmpty() && next != cursor) PageButton(label("r.recipients.more")) {
        earlier = rows
        cursor = next
    }
}
