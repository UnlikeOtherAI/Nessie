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
    val going = status == "sending" || status == "paused"
    var editing by remember(path) { mutableStateOf(false) }
    var reviewing by remember(path) { mutableStateOf(false) }
    var cancelling by remember(path) { mutableStateOf(false) }
    val resume = {
        actions.submitRecovering("resume", { error ->
            outreachRefusal(session, error, label("r.delivery.resumeFailed"))
        }) {
            session.post("$path/resume", JSONObject())
            actions.refresh()
        }
    }
    NessiePageHeader(batch.clientMarketingLabel(), subtitle = outreachStatusLine(session, batch))
    if (draft || status == "approved") {
        if (status == "proposed") NessiePageMargin { NessieNotice(label("r.setup.proposedNotice")) }
        if (status == "approved") NessiePageMargin {
            NessieNotice(outreachCount(session, "r.setup.scheduledNotice", batch.obj("counts").optInt("recipients"),
                "when" to session.copy.date(batch.text("scheduledFor"))))
        }
        NessieSection(title = label("r.setup.title")) {
            NessieValueRow(label("r.setup.channel"), sender?.clientMarketingLabel()
                ?: batch.optJSONObject("endpoint")?.text("label")
                ?: outreachCopy(session, "r.table.channelGone",
                    "channel" to label("r.channels." + batch.text("channel"))))
            NessieValueRow(label("r.purpose.label"), label("r.purpose." + batch.text("purpose")))
            val scheduled = session.copy.date(batch.text("scheduledFor"))
            NessieValueRow(label("r.setup.when"), scheduled.ifEmpty { label("r.setup.whenNow") })
        }
        if (batch.text("subject").isNotEmpty()) PageNote(batch.text("subject"))
        OutreachWords(session, batch.text("channel"), batch.text("body"))
    }
    if (batch.text("templateId").isNotEmpty()) PageButton(label("r.message.template")) {
        session.open("$outreachHome/templates/${segment(batch.text("templateId"))}")
    }
    if ((writer || canReply) && draft) {
        if (writer) PageButton(label("t.grid.edit"), actions.busy == null) {
            editing = !editing
            reviewing = false
        }
        if (editing && writer) OutreachBatchEditor(session, path, batch, rights, actions) {
            editing = false
            actions.refresh()
        }
        if (!editing && !reviewing) PageButton(label("r.setup.review"), actions.busy == null) { reviewing = true }
        if (reviewing) {
            val blocked = if (sendable) "" else label(if (sender?.text("status") == "active") {
                "r.errors.OUTREACH_NOT_AUTHORIZED"
            } else "r.errors.OUTREACH_SENDER_UNAVAILABLE")
            OutreachReview(session, path, batch.id, blocked, actions, close = { reviewing = false }) {
                reviewing = false
                actions.refresh()
            }
        }
    }
    if (!draft && status != "approved") {
        OutreachDelivery(session, path, batch, sender?.id.orEmpty(), sendable, actions, resume)
    }
    if (batch.optBoolean("cancelRequested")) {
        if (!going) PageNote(label("r.delivery.stopping"))
    } else if ((writer || canReply) && status in listOf("draft", "proposed", "approved", "paused", "sending")) {
        PageButton(label(if (going) "r.cancel.stop" else "r.actions.cancelBatch"), actions.busy == null) {
            cancelling = true
        }
    }
    LaunchedEffect(path, status) {
        while (status in listOf("approved", "sending")) {
            delay(if (status == "sending") 4_000 else 15_000)
            if (actions.busy == null) actions.refresh()
        }
    }
    val button = label(if (going) "r.cancel.stop" else "r.actions.cancelBatch")
    NessieConfirm(
        isPresented = cancelling,
        title = outreachCopy(session, if (going) "r.cancelStopTitle" else "r.cancel.title",
            "name" to batch.clientMarketingLabel()),
        confirmTitle = button, cancelTitle = label("r.cancel.keep"),
        message = if (going) outreachCount(session, "r.cancel.goingBody", batch.obj("counts").optInt("pending"))
        else label("r.cancel.body"),
        onDismiss = { cancelling = false },
        onConfirm = {
            actions.submitRecovering("cancel", { error ->
                outreachRefusal(session, error, label("r.cancel.failed"))
            }) {
                session.post("$path/cancel", JSONObject())
                actions.refresh()
            }
        },
    )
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
    if (options.failed) NessieErrorState(label("r.batch.loadFailed"), onRetry = actions::refresh)
    val (lists, templates) = options.value ?: return
    val channel = rights.endpoints.firstOrNull { it.id == endpoint }?.text("provider").orEmpty()
    ClientMarketingField(label("r.new.name"), name, { name = it.take(120) })
    if (new) PageNote(label("r.new.nameHelp"))
    if (new && rights.creators.isEmpty()) {
        PageNote(label("r.new.noChannel"))
        PageButton(label("r.new.noChannelLink")) { session.open("/comms/accounts") }
    } else if (new) {
        ClientMarketingChoice(label("r.new.channel"), endpoint, rights.creators.clientMarketingOptions()) {
            endpoint = it
            template = ""
        }
        PageNote(label("r.new.channelHelp"))
    }
    if (new || batch.obj("audience").text("kind") == "list") {
        ClientMarketingChoice(label("r.new.list"), list, lists.filter { it.id.isNotEmpty() }.map {
            it.id to outreachCopy(session, "r.new.listOption", "name" to it.clientMarketingLabel(),
                "people" to it.optInt("count"))
        }) { list = it }
        val chosen = lists.firstOrNull { it.id == list }
        if (chosen != null) PageNote(outreachCount(session, "r.setup.listCount", chosen.optInt("count")))
        else if (new) PageNote(label("r.new.listHelp"))
    }
    ClientMarketingChoice(label("r.purpose.label"), purpose, listOf("marketing", "service").map {
        it to label("r.purpose.$it")
    }) { purpose = it }
    PageNote(label("r.purpose.help.$purpose"))
    ClientMarketingChoice(label("r.setup.sourceLanguage"), language, outreachLanguages()) { language = it }
    val usable = templates.filter { (it.text("archivedAt").isEmpty() || it.id == template) &&
        it.rows("variants").any { variant ->
            variant.text("channel") == channel &&
                (channel != "whatsapp" || variant.text("approvalState") == "approved")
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
        OutreachMessageNote(session, body, if (channel == "email") subject else "", channel)
    }
    if (channel == "email") rights.endpoints.find { it.id == endpoint }?.let { OutreachSignature(session, it) }
    val selected = usable.firstOrNull { it.id == template }
    val placeholders = if (selected != null) {
        selected.rows("mergeFields").filter { it.text("source") == "custom" }.map { it.text("key") }
    } else Regex("""\{\{\s*([a-z][a-z0-9_]{0,39})\s*\}\}""").findAll(normalizeOutreachTokens("$subject\n$body"))
        .map { it.groupValues[1] }.filter { it !in listOf("name", "first_name") }.distinct().toList()
    placeholders.forEach { field ->
        ClientMarketingField(field, fields[field].orEmpty(), { fields = fields + (field to it) })
    }
    if (channel != "whatsapp") {
        NessieSwitchRow(label("r.setup.translate"), translate, { translate = it })
        PageNote(label("r.setup.translateHelp"))
        PageButton(label("r.setup.translateLink")) { session.open("/comms/translation-settings") }
    }
    NessieSwitchRow(label("r.setup.whenLater"), schedule, { schedule = it })
    if (schedule) NessiePageMargin {
        LocalDateTimeRow(session.copy, label("r.setup.whenAt"), date, { date = it }, mode = NessieDateMode.DateTime,
            min = Date())
    }
    val hasWording = selected != null || channel != "whatsapp" && body.isNotBlank() &&
        (channel != "email" || subject.isNotBlank()) &&
        outreachMessageFits(body, if (channel == "email") subject else "", channel)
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
            input.put("body", normalizeOutreachTokens(body))
            if (channel == "email") input.put("subject", normalizeOutreachTokens(subject))
        }
        actions.submitRecovering("save", { error ->
            outreachRefusal(session, error, label(if (new) "r.new.failed" else "r.errors.notSaved"))
        }) {
            val result = session.exchange(path, if (new) "POST" else "PATCH", input).getJSONObject("data")
            require(result.id.isNotEmpty())
            saved(result)
        }
    }
}
