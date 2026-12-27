package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Locale

/** The languages a wording can be written in, each under its own name. */
internal fun outreachLanguages() = listOf("ar", "bn", "cs", "da", "de", "el", "en", "en-GB", "en-US", "es",
    "fi", "fr", "he", "hi", "hu", "id", "it", "ja", "ko", "ms", "nl", "no", "pl", "pt", "pt-BR", "ro", "ru",
    "sk", "sv", "th", "tr", "uk", "ur", "vi", "zh", "zh-CN", "zh-TW").map {
    val locale = Locale.forLanguageTag(it)
    it to locale.getDisplayName(locale)
}

@Composable
internal fun OutreachTemplateCreate(session: PageSession, root: String, actions: PageActions) {
    fun label(key: String) = outreachCopy(session, key)
    var name by remember { mutableStateOf("") }
    var purpose by remember { mutableStateOf("marketing") }
    var language by remember { mutableStateOf(session.copy.locale.language) }
    PageNote(label("t.new.lead"))
    ClientMarketingField(label("t.new.name"), name, { name = it.take(120) })
    PageNote(label("t.new.nameHelp"))
    ClientMarketingChoice(label("r.purpose.label"), purpose, listOf("marketing", "service").map {
        it to label("r.purpose.$it")
    }) { purpose = it }
    PageNote(label("t.new.purposeHelp.$purpose"))
    ClientMarketingChoice(label("t.new.language"), language, outreachLanguages()) { language = it }
    PageNote(label("t.new.languageHelp"))
    PageButton(label("t.new.create"), name.isNotBlank() && actions.busy == null) {
        actions.submitRecovering("create", { templateRefusal(session, it, label("t.new.failed")) }) {
            val result = session.post(root, clientMarketingBody("name" to name.trim(), "purpose" to purpose,
                "defaultLanguage" to language)).obj("template")
            require(result.id.isNotEmpty())
            session.open("$outreachHome/templates/${segment(result.id)}")
        }
    }
}

private data class OutreachVariantAction(val kind: String, val channel: String, val row: JSONObject = JSONObject())

@Composable
internal fun OutreachTemplate(
    session: PageSession,
    path: String,
    template: JSONObject,
    rights: OutreachRights,
    actions: PageActions,
) {
    fun label(key: String) = outreachCopy(session, key)
    val current = template.clientMarketingLabel()
    var name by remember(path, current) { mutableStateOf(current) }
    var panel by remember(path) { mutableStateOf<OutreachVariantAction?>(null) }
    NessiePageHeader(current, subtitle = label("t.page.purposeLine." + template.text("purpose")))
    val first = Locale.forLanguageTag(template.text("defaultLanguage")).getDisplayName(session.copy.locale)
    PageNote(outreachCopy(session, "t.page.writtenIn", "language" to first))
    // An archived template is read only until it is restored.
    val archived = template.text("archivedAt").isNotEmpty()
    val writable = rights.canWrite && !archived
    if (archived) PageNote(label("t.archive.archivedNotice"))
    if (writable) {
        ClientMarketingField(label("t.page.rename"), name, { name = it.take(120) })
        if (name != current) PageButton(label("t.variant.save"), name.isNotBlank() && actions.busy == null) {
            actions.submitRecovering("rename", { templateRefusal(session, it, label("t.page.renameFailed")) }) {
                session.exchange(path, "PATCH", clientMarketingBody("name" to name.trim()))
                actions.refresh()
            }
        }
    }
    for (channel in listOf("email", "sms", "whatsapp")) {
        NessieSection(title = outreachCopy(session, "t.grid.label", "channel" to label("r.channels.$channel"))) {
            val variants = template.rows("variants").filter { it.text("channel") == channel }
            val waiting = variants.count { it.text("approvalState") == "submitted" }
            PageNote(if (channel == "whatsapp" && waiting > 0) outreachCount(session, "t.grid.waiting", waiting)
                // Without a channel to submit through, a WhatsApp wording is only ever put into a reply.
                else label(if (channel == "whatsapp" && rights.templateSenders.isEmpty()) "t.grid.lead.whatsappReplies"
                    else "t.grid.lead.$channel"))
            if (variants.isEmpty()) PageNote(label("t.list.noWording"))
            for (row in variants) key(row.id) {
                val language = row.text("language")
                val approval = row.text("approvalState")
                val latest = variants.none {
                    it.text("language") == language && it.optInt("revision") > row.optInt("revision")
                }
                var open by remember { mutableStateOf(false) }
                ClientMarketingLink(Locale.forLanguageTag(language).getDisplayName(session.copy.locale),
                    label("t.approval.$approval")) { open = !open }
                if (open) {
                    if (row.text("subject").isNotEmpty()) PageNote(row.text("subject"))
                    OutreachWords(session, channel, row.text("body"))
                    if (!latest) PageNote(label("t.grid.stillSending"))
                    if (row.text("rejectionReason").isNotEmpty()) PageNote(outreachCopy(session, "t.grid.rejected",
                        "reason" to row.text("rejectionReason")))
                    if (latest && writable) {
                        PageButton(label("t.grid.edit")) { panel = OutreachVariantAction("edit", channel, row) }
                        if (language == template.text("defaultLanguage")) {
                            PageButton(label("t.grid.translate")) {
                                panel = OutreachVariantAction("translate", channel, row)
                            }
                        }
                        if (channel == "whatsapp" && approval == "draft" && rights.templateSenders.isNotEmpty()) {
                            PageButton(label("t.grid.submit")) { panel = OutreachVariantAction("submit", channel, row) }
                        }
                    }
                }
            }
            if (writable) PageButton(label("t.grid.addLanguage")) {
                panel = OutreachVariantAction("edit", channel)
            }
        }
    }
    OutreachTemplateFields(session, path, template, writable, actions)
    if (rights.canWrite) OutreachTemplateArchive(session, path, current, archived, actions)
    panel?.takeIf { writable }?.let { selected ->
        key(selected.kind, selected.channel, selected.row.id) {
            OutreachVariantEditor(session, path, template, rights, actions, selected) { panel = null }
        }
    }
}

@Composable
private fun OutreachTemplateArchive(
    session: PageSession, path: String, name: String, archived: Boolean, actions: PageActions,
) {
    fun label(key: String) = outreachCopy(session, key)
    var asking by remember(path) { mutableStateOf(false) }
    fun set(value: Boolean) {
        val failed = label(if (value) "t.archive.failed" else "t.archive.restoreFailed")
        actions.submitRecovering("archive", { templateRefusal(session, it, failed) }) {
            session.exchange(path, "PATCH", clientMarketingBody("archived" to value))
            actions.refresh()
        }
    }
    PageButton(label(if (archived) "t.actions.restore" else "t.actions.archive"), actions.busy == null) {
        if (archived) set(false) else asking = true
    }
    NessieConfirm(
        isPresented = asking,
        title = outreachCopy(session, "t.archive.title", "name" to name),
        message = label("t.archive.body"),
        confirmTitle = label("t.actions.archive"),
        cancelTitle = label("r.actions.cancel"),
        onDismiss = { asking = false },
        onConfirm = { set(true) },
    )
}

@Composable
private fun OutreachVariantEditor(
    session: PageSession,
    path: String,
    template: JSONObject,
    rights: OutreachRights,
    actions: PageActions,
    selected: OutreachVariantAction,
    close: () -> Unit,
) {
    fun label(key: String) = outreachCopy(session, key)
    val (kind, channel, row) = selected
    // A wording keeps its language. A new one and a translation go into one this channel does not have yet.
    val written = template.rows("variants").filter { it.text("channel") == channel }
        .map { it.text("language").lowercase() }.toSet()
    val free = outreachLanguages().filter { it.first.lowercase() !in written }
    val adding = kind == "edit" && row.id.isEmpty()
    var language by remember { mutableStateOf(when {
        kind == "translate" -> ""
        !adding -> row.text("language")
        else -> template.text("defaultLanguage").let { preferred ->
            if (free.any { it.first == preferred }) preferred else free.firstOrNull()?.first.orEmpty()
        }
    }) }
    var subject by remember { mutableStateOf(row.text("subject")) }
    var body by remember { mutableStateOf(row.text("body")) }
    val channels = rights.templateSenders
    var endpoint by remember { mutableStateOf(channels.firstOrNull()?.id.orEmpty()) }
    var category by remember { mutableStateOf(if (template.text("purpose") == "marketing") "marketing" else "utility") }
    val from = Locale.forLanguageTag(row.text("language")).getDisplayName(session.copy.locale)
    val title = when (kind) {
        "submit" -> outreachCopy(session, "t.submit.title", "language" to from)
        "translate" -> outreachCopy(session, "t.translate.title", "language" to from)
        else -> outreachCopy(session, "t.grid.label", "channel" to label("r.channels.$channel"))
    }
    val valid = when (kind) {
        "submit" -> endpoint.isNotEmpty()
        "translate" -> language.isNotEmpty()
        else -> language.isNotEmpty() && (!adding || language.lowercase() !in written) && body.isNotBlank() &&
            (channel != "email" || subject.isNotBlank()) &&
            outreachMessageFits(body, if (channel == "email") subject else "", channel)
    }
    val saveTitle = label(when (kind) {
        "submit" -> "t.submit.send"
        "translate" -> "t.translate.go"
        else -> "t.variant.save"
    })
    fun save() {
        actions.submitRecovering(kind, { error ->
            templateRefusal(session, error, label(when (kind) {
                "submit" -> "t.submit.failed"
                "translate" -> "t.translate.failed"
                else -> "t.variant.failed"
            }))
        }) {
            val variants = "$path/variants"
            when (kind) {
                "submit" -> session.post("$variants/${segment(row.id)}/submit",
                    clientMarketingBody("category" to category, "endpointId" to endpoint))
                "translate" -> session.post("$variants/translate",
                    clientMarketingBody("channel" to channel, "language" to language))
                else -> {
                    val input = clientMarketingBody("channel" to channel, "language" to language,
                        "body" to normalizeOutreachTokens(body))
                    if (channel == "email") input.put("subject", normalizeOutreachTokens(subject))
                    session.exchange(variants, "PUT", input)
                }
            }
            close()
            actions.refresh()
        }
    }
    LaunchedEffect(Unit) { actions.clearError() }
    val leave = { if (actions.busy == null) { actions.clearError(); close() } }
    NessieSheet(title, isPresented = true, onClose = leave, size = NessieSheetSize.Large) {
        if (kind == "submit") {
            PageNote(label("t.submit.lead"))
            OutreachWords(session, channel, row.text("body"))
            if (channels.isEmpty()) PageNote(label("t.submit.noChannel"))
            ClientMarketingChoice(label("t.submit.channel"), endpoint, channels.clientMarketingOptions()) {
                endpoint = it
            }
            val categories = listOf("marketing", "utility", "authentication")
            ClientMarketingChoice(label("t.submit.category"), category,
                categories.map { it to label("t.submit.categories.$it") }) { category = it }
            PageNote(label("t.submit.categoryHelp.$category"))
            PageNote(label("t.submit.channelHelp"))
        } else {
            if (kind == "translate") {
                PageNote(outreachCopy(session, "t.translate.lead", "channel" to label("r.channels.$channel"),
                    "language" to from))
                OutreachWords(session, channel, row.text("body"))
            } else {
                PageNote(outreachCopy(session, "t.variant.lead", "channel" to label("r.channels.$channel")))
                if (channel == "whatsapp" && row.id.isNotEmpty() && row.text("approvalState") != "draft") {
                    PageNote(label("t.variant.newRevision"))
                }
                if (row.text("approvalState") == "rejected" && row.text("rejectionReason").isNotEmpty()) {
                    PageNote(outreachCopy(session, "t.variant.rejectedBecause",
                        "reason" to row.text("rejectionReason")))
                }
            }
            if (kind == "edit" && !adding) {
                PageNote(label("t.variant.language") + ": " +
                    Locale.forLanguageTag(language).getDisplayName(session.copy.locale))
            } else ClientMarketingChoice(
                label(if (kind == "translate") "t.translate.into" else "t.variant.language"), language, free) {
                language = it
            }
            if (kind == "edit") {
                if (channel == "email") ClientMarketingField(label("t.variant.subject"), subject, { subject = it })
                OutreachBodyEditor(session, label("t.variant.body"), body, channel == "email") { body = it }
                if (channel == "email") OutreachEmailMedia(session, actions) { markup ->
                    body = listOf(body.trimEnd(), markup).filter(String::isNotEmpty).joinToString("\n\n")
                }
                OutreachMessageNote(session, body, if (channel == "email") subject else "", channel)
                if (channel == "sms") PageNote(session.smsEstimate(body))
                val keys = listOf("first_name", "name") + template.rows("mergeFields").map { it.text("key") }
                PageNote(outreachCopy(session, "t.variant.fieldsHelp", "fields" to keys.joinToString { "{{$it}}" }))
            }
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        PageButton(saveTitle, valid && actions.busy == null, onClick = ::save)
        PageButton(label("r.actions.cancel"), actions.busy == null, onClick = leave)
    }
}
