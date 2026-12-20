package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Locale

internal fun outreachLanguages() = listOf("en", "cs", "de", "es", "fr", "it").map {
    val locale = Locale.forLanguageTag(it)
    it to locale.getDisplayLanguage(locale)
}

@Composable
internal fun OutreachTemplateCreate(session: PageSession, root: String, actions: PageActions) {
    fun label(key: String) = outreachCopy(session, key)
    var name by remember { mutableStateOf("") }
    var purpose by remember { mutableStateOf("marketing") }
    var language by remember { mutableStateOf(session.copy.locale.language) }
    ClientMarketingField(label("t.new.name"), name, { name = it.take(120) })
    ClientMarketingChoice(label("r.purpose.label"), purpose, listOf("marketing", "service").map {
        it to label("r.purpose.$it")
    }) { purpose = it }
    ClientMarketingChoice(label("t.new.language"), language, outreachLanguages()) { language = it }
    PageButton(label("t.new.create"), name.isNotBlank() && actions.busy == null) {
        actions.submit("create", label("r.batch.notFound")) {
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
    PageNote(outreachCopy(session, "t.page.writtenIn", "language" to template.text("defaultLanguage")))
    if (rights.canWrite) {
        ClientMarketingField(label("t.page.rename"), name, { name = it.take(120) })
        if (name != current) PageButton(label("t.variant.save"), name.isNotBlank() && actions.busy == null) {
            actions.submit("rename", label("r.batch.notFound")) {
                session.exchange(path, "PATCH", clientMarketingBody("name" to name.trim()))
                actions.refresh()
            }
        }
    }
    for (channel in listOf("email", "sms", "whatsapp")) {
        NessieSection(title = outreachCopy(session, "t.grid.label", "channel" to label("r.channels.$channel"))) {
            val variants = template.rows("variants").filter { it.text("channel") == channel }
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
                    PageNote(row.text("body"))
                    if (row.text("rejectionReason").isNotEmpty()) PageNote(outreachCopy(session, "t.grid.rejected",
                        "reason" to row.text("rejectionReason")))
                    if (latest && rights.canWrite) {
                        PageButton(label("t.grid.edit")) { panel = OutreachVariantAction("edit", channel, row) }
                        if (language == template.text("defaultLanguage")) {
                            PageButton(label("t.grid.translate")) {
                                panel = OutreachVariantAction("translate", channel, row)
                            }
                        }
                        if (channel == "whatsapp" && approval == "draft") {
                            PageButton(label("t.grid.submit")) { panel = OutreachVariantAction("submit", channel, row) }
                        }
                    }
                }
            }
            if (rights.canWrite) PageButton(label("t.grid.addLanguage")) {
                panel = OutreachVariantAction("edit", channel)
            }
        }
    }
    OutreachTemplateFields(session, path, template, rights.canWrite, actions)
    panel?.takeIf { rights.canWrite }?.let { selected ->
        key(selected.kind, selected.channel, selected.row.id) {
            OutreachVariantEditor(session, path, template, rights, actions, selected) { panel = null }
        }
    }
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
    var language by remember { mutableStateOf(if (kind == "translate") ""
        else row.text("language").ifEmpty { template.text("defaultLanguage") }) }
    var subject by remember { mutableStateOf(row.text("subject")) }
    var body by remember { mutableStateOf(row.text("body")) }
    val channels = rights.writers.filter { it.text("provider") == "whatsapp" }
    var endpoint by remember { mutableStateOf(channels.firstOrNull()?.id.orEmpty()) }
    var category by remember { mutableStateOf(if (template.text("purpose") == "marketing") "marketing" else "utility") }
    if (kind == "submit") {
        ClientMarketingChoice(label("t.submit.channel"), endpoint, channels.clientMarketingOptions()) { endpoint = it }
        ClientMarketingChoice(label("t.submit.category"), category, listOf("marketing", "utility", "authentication").map {
            it to label("t.submit.categories.$it")
        }) { category = it }
        PageNote(label("t.submit.categoryHelp.$category"))
    } else {
        ClientMarketingChoice(label(if (kind == "translate") "t.translate.into" else "t.variant.language"), language,
            outreachLanguages().filter { kind != "translate" || it.first != template.text("defaultLanguage") }) {
            language = it
        }
        if (kind == "edit") {
            if (channel == "email") ClientMarketingField(label("t.variant.subject"), subject, { subject = it })
            OutreachBodyEditor(session, label("t.variant.body"), body, channel == "email") { body = it }
            if (channel == "email") OutreachEmailMedia(session, actions) { markup ->
                body = listOf(body.trimEnd(), markup).filter(String::isNotEmpty).joinToString("\n\n")
            }
        }
    }
    val valid = when (kind) {
        "submit" -> endpoint.isNotEmpty()
        "translate" -> language.isNotEmpty()
        else -> language.isNotEmpty() && body.isNotBlank() && (channel != "email" || subject.isNotBlank())
    }
    PageButton(label(when (kind) {
        "submit" -> "t.submit.send"
        "translate" -> "t.translate.go"
        else -> "t.variant.save"
    }), valid && actions.busy == null) {
        actions.submit(kind, label("r.batch.notFound")) {
            val variants = "$path/variants"
            when (kind) {
                "submit" -> session.post("$variants/${segment(row.id)}/submit",
                    clientMarketingBody("category" to category, "endpointId" to endpoint))
                "translate" -> session.post("$variants/translate",
                    clientMarketingBody("channel" to channel, "language" to language))
                else -> {
                    val input = clientMarketingBody("channel" to channel, "language" to language, "body" to body)
                    if (channel == "email") input.put("subject", subject)
                    session.exchange(variants, "PUT", input)
                }
            }
            close()
            actions.refresh()
        }
    }
    PageButton(label("r.actions.cancel"), actions.busy == null, close)
}
