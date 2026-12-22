package works.nessie.chat

import android.text.Html
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Locale
import java.util.UUID

@Composable
internal fun NewsletterContent(
    session: PageSession,
    path: String,
    id: String,
    campaign: JSONObject,
    actions: PageActions,
    exit: NewsletterExit,
    ready: Boolean,
    reloaded: (JSONObject) -> Unit,
) {
    val initial = campaign.optJSONObject("content")
    if (initial == null) {
        NessieErrorState(newsletterCopy(session, "campaign.notFound"), onRetry = actions::refresh)
        return
    }
    val readOnly = campaign.text("status") != "draft" || session.uri.getQueryParameter("preview") == "1"
    val writable by rememberUpdatedState(ready && !readOnly)
    val grant by rememberUpdatedState(LocalGrantRevision.current)
    if (readOnly) {
        // Scheduling from another session can replace a draft while Preview is off.
        // Use the admitted campaign, never the previous local editor contents.
        val assets = if (campaign.optJSONObject("sendContext") == null) {
            NewsletterContentAssets(session, actions)
        } else emptyList()
        NewsletterPreview(session, campaign, initial, campaign.text("subject"), campaign.text("previewText"), assets, actions)
        return
    }
    var document by remember(path) { mutableStateOf(initial) }
    var revision by remember(path) { mutableIntStateOf(campaign.optInt("contentRevision")) }
    var saved by remember(path) {
        mutableStateOf(NewsletterSnapshot(initial.toString(), campaign.text("subject"), campaign.text("previewText")))
    }
    var confirmReload by remember(path) { mutableStateOf(false) }
    var failed by remember(path) { mutableStateOf(false) }
    var subject by remember(path) { mutableStateOf(saved.subject) }
    var intro by remember(path) { mutableStateOf(saved.intro) }
    var history by remember(path) { mutableStateOf(emptyList<NewsletterDraft>()) }
    var future by remember(path) { mutableStateOf(emptyList<NewsletterDraft>()) }
    var preview by remember(path) { mutableStateOf(false) }
    var template by remember(path) { mutableStateOf("") }
    fun label(key: String) = newsletterCopy(session, key)
    fun draft() = NewsletterDraft(document, subject, intro)
    fun restore(next: NewsletterDraft) {
        document = next.document
        subject = next.subject
        intro = next.intro
    }
    fun replace(next: NewsletterDraft) {
        history = (history + draft()).takeLast(40)
        future = emptyList()
        restore(next)
    }
    fun edit(next: JSONObject) {
        replace(draft().copy(document = next))
    }
    fun snapshot() = NewsletterSnapshot(document.toString(), subject, intro)
    val current = snapshot()
    val dirty = current != saved
    // A tap during an autosave joins its writer. The destination only applies to that
    // attempt, so a failed save cannot navigate after a later, unrelated retry.
    var afterSave by remember(path) { mutableStateOf<String?>(null) }
    val canFinish = ready && afterSave == null && (actions.busy == null || actions.busy == "save")
    fun save(destination: String? = null, asTemplate: Boolean = false) {
        if (!writable || afterSave != null) return
        if (actions.busy != null) {
            if (actions.busy == "save" && destination != null) afterSave = destination
            return
        }
        afterSave = destination
        val startGrant = grant
        val templateName = template.trim()
        val templateContent = document
        failed = false
        actions.submitRecovering("save", {
            afterSave = null
            failed = true
            label("errors.notSaved")
        }) {
            writeNewsletterEdits({ afterSave != null }, ::snapshot, { saved }) { sent ->
                check(writable && startGrant == grant)
                if (saved.body != sent.body) {
                    val next = session.exchange("$path/content", "PUT", clientMarketingBody(
                        "baseRevision" to revision, "content" to JSONObject(sent.body),
                    )).getJSONObject("data")
                    revision = next.getInt("contentRevision")
                    saved = saved.copy(body = sent.body)
                }
                val changes = sent.changedFields(saved)
                if (changes.isNotEmpty()) {
                    check(writable && startGrant == grant)
                    val updated = session.exchange(path, "PATCH", JSONObject(changes)).getJSONObject("data")
                    saved = saved.copy(
                        subject = if ("subject" in changes) updated.text("subject") else saved.subject,
                        intro = if ("previewText" in changes) updated.text("previewText") else saved.intro,
                    )
                    val reconciled = snapshot().reconcile(sent, saved)
                    subject = reconciled.subject
                    intro = reconciled.intro
                }
            }
            if (asTemplate) {
                check(writable && startGrant == grant)
                session.post("$newsletterApi/templates", clientMarketingBody(
                    "name" to templateName, "content" to templateContent,
                ))
                if (template.trim() == templateName) template = ""
            }
            val target = afterSave
            afterSave = null
            if (target != null && snapshot() == saved && writable && startGrant == grant) session.open(target)
        }
    }
    fun reload() {
        val startGrant = grant
        val before = snapshot()
        actions.submitRecovering("reload", { error ->
            if (error.accessLost) actions.refresh()
            session.copy("Try again")
        }) {
            val latest = session.get(path)
            // A failed read, new authorization or a keystroke after confirmation
            // must leave the old editor and revision untouched.
            check(latest.id == id && latest.optJSONObject("content") != null && latest.getInt("contentRevision") >= 0)
            check(startGrant == grant && writable && snapshot() == before)
            reloaded(latest)
        }
    }
    val campaignAddress = "$newsletterHome/campaigns/$id"
    NewsletterSaving(session, exit, actions, current, dirty, ready && !confirmReload, failed,
        campaignAddress, canFinish) { destination -> save(destination) }
    NessieConfirm(confirmReload, label("builder.reload"),
        label(if (dirty) "native.discard" else "builder.reload"), label("actions.cancel"),
        onConfirm = { confirmReload = false; reload() }, onDismiss = { confirmReload = false })
    val assets = NewsletterContentAssets(session, actions, canFinish) {
        save("$newsletterHome?tab=settings")
    }
    if (NewsletterDesigner(session, draft(), assets, actions.busy == null, ::replace)) return
    NessieSwitchRow(label("actions.preview"), preview, { preview = it })
    if (preview) {
        NewsletterPreview(session, campaign, document, subject, intro, assets, actions)
    } else {
        NewsletterReplaceContent(session, actions) { replace(draft().applying(it)) }
        ClientMarketingField(label("setup.subjectLine"), subject, { subject = it.take(200) })
        ClientMarketingField(label("setup.previewText"), intro, { intro = it.take(200) })
        PageButton(label("builder.undo"), history.isNotEmpty() && actions.busy == null) {
            future = future + draft()
            restore(history.last())
            history = history.dropLast(1)
        }
        PageButton(label("builder.redo"), future.isNotEmpty() && actions.busy == null) {
            history = history + draft()
            restore(future.last())
            future = future.dropLast(1)
        }
        val rendered = readPage("newsletter-catalogue", actions.version) {
            session.render("catalogue", session.newsletterWords()) as JSONObject
        }
        if (rendered.failed) NessieErrorState(label("errors.notSaved"), onRetry = actions::refresh)
        val catalogue = rendered.value ?: return
        NewsletterContentStyle(session, catalogue, document.obj("root").obj("props")) { style ->
            edit(JSONObject(document.toString()).put("root", clientMarketingBody("props" to style)))
        }
        NewsletterContentBlocks(session, document.rows("content"), assets, catalogue, "Root") {
            edit(JSONObject(document.toString()).put("content", JSONArray(it)))
        }
    }
    PageButton(label("native.save"), dirty && ready && actions.busy == null) { save() }
    PageButton(label("builder.done"), canFinish) { save(campaignAddress) }
    PageButton(label("builder.reload"), ready && actions.busy == null) { confirmReload = true }
    ClientMarketingField(label("template.name"), template, { template = it.take(120) })
    PageButton(label("builder.saveTemplate"), template.isNotBlank() && ready && actions.busy == null) { save(asTemplate = true) }
}

@Composable
private fun NewsletterContentStyle(session: PageSession, catalogue: JSONObject, style: JSONObject, change: (JSONObject) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    PageButton(newsletterCopy(session, "builder.style.title")) { expanded = !expanded }
    if (!expanded) return
    for ((key, label) in listOf("fontFamily" to "font", "headingFontFamily" to "headingFont",
        "accentColor" to "accentColor", "backgroundColor" to "backgroundColor",
        "cardColor" to "cardColor", "textColor" to "textColor")) {
        if (key == "headingFontFamily" || key == "fontFamily") {
            val same = if (key == "headingFontFamily") listOf("" to newsletterCopy(session, "builder.style.sameFont")) else emptyList()
            ClientMarketingChoice(newsletterCopy(session, "builder.style.$label"), style.text(key),
                same + catalogue.newsletterItems("fonts").map { it.toString() to it.toString() }) { font ->
                change(JSONObject(style.toString()).apply { if (font.isBlank()) remove(key) else put(key, font) })
            }
        } else ClientMarketingField(newsletterCopy(session, "builder.style.$label"), style.text(key), { value ->
            val next = JSONObject(style.toString())
            if (value.isEmpty() && key in listOf("headingFontFamily", "cardColor")) next.remove(key)
            else next.put(key, value)
            change(next)
        })
    }
    ClientMarketingChoice(newsletterCopy(session, "builder.style.buttonShape"),
        style.text("buttonShape").ifEmpty { "rounded" },
        listOf("rounded", "pill", "square").map { it to newsletterCopy(session, "builder.choices.buttonShape.$it") }) {
        change(JSONObject(style.toString()).put("buttonShape", it))
    }
}

private fun newsletterBlockName(session: PageSession, type: String): String =
    newsletterCopy(session, "builder.blocks.${if (type == "Picture") "image" else type.lowercase(Locale.ROOT)}.name")

private fun newsletterChildren(type: String, props: JSONObject): List<String> = when (type) {
    "Section", "Card" -> listOf("blocks")
    "Columns" -> when (props.text("layout")) {
        "quarters" -> listOf("left", "middle", "middleRight", "right")
        "thirds" -> listOf("left", "middle", "right")
        else -> listOf("left", "right")
    }
    else -> emptyList()
}

@Composable
private fun NewsletterContentBlocks(
    session: PageSession,
    blocks: List<JSONObject>,
    pictures: List<JSONObject>,
    catalogue: JSONObject,
    parent: String,
    change: (List<JSONObject>) -> Unit,
) {
    for ((index, block) in blocks.withIndex()) key(block.obj("props").text("id")) {
        val type = block.text("type")
        val props = block.obj("props")
        fun update(nextProps: JSONObject) {
            val next = JSONObject(block.toString()).put("props", nextProps)
            change(blocks.toMutableList().apply { set(index, next) })
        }
        var open by remember { mutableStateOf(false) }
        ClientMarketingLink(newsletterBlockName(session, type)) { open = !open }
        if (open) {
            NewsletterProperties(session, props, catalogue.obj("settings").rows(type), catalogue, pictures, ::update)
            for ((number, slot) in newsletterChildren(type, props).withIndex()) key(slot) {
                if (type == "Columns") PageNote(newsletterCopy(session, "builder.fields.item", "index" to number + 1))
                NewsletterContentBlocks(session, props.rows(slot), pictures, catalogue, type) {
                    update(JSONObject(props.toString()).put(slot, JSONArray(it)))
                }
            }
            if (index > 0) PageButton(newsletterCopy(session, "builder.moveUp")) {
                change(blocks.toMutableList().apply { add(index - 1, removeAt(index)) })
            }
            if (index < blocks.lastIndex) PageButton(newsletterCopy(session, "builder.moveDown")) {
                change(blocks.toMutableList().apply { add(index + 1, removeAt(index)) })
            }
            PageButton(newsletterCopy(session, "builder.actions.duplicate")) {
                change(blocks.toMutableList().apply { add(index + 1, newsletterCopyBlock(block)) })
            }
            PageButton(newsletterCopy(session, "builder.actions.remove")) {
                change(blocks.toMutableList().apply { removeAt(index) })
            }
        }
    }
    val types = catalogue.obj("settings").keys().asSequence().filter { type ->
        parent == "Root" || parent == "Section" && type == "Columns" ||
            parent != "Card" && type == "Card" || type !in setOf("Columns", "Section", "Card")
    }.sorted().toList()
    ClientMarketingChoice(newsletterCopy(session, "builder.addBlock"), "",
        types.map { it to newsletterBlockName(session, it) }) { type ->
        change(blocks + newsletterCopyBlock(catalogue.getJSONObject("fresh").getJSONObject(type)))
    }
}

private fun newsletterCopyBlock(block: JSONObject): JSONObject {
    val props = JSONObject(block.obj("props").toString()).put("id", UUID.randomUUID().toString())
    for (slot in newsletterChildren(block.text("type"), props)) {
        props.put(slot, JSONArray(props.rows(slot).map(::newsletterCopyBlock)))
    }
    return clientMarketingBody("type" to block.text("type"), "props" to props)
}

@Composable
private fun NewsletterPreview(
    session: PageSession, campaign: JSONObject, document: JSONObject, subject: String, intro: String,
    assets: List<JSONObject>, actions: PageActions,
) {
    val sender = listOf(campaign.text("fromName"), campaign.obj("sender").text("address"))
        .filter(String::isNotBlank).joinToString(" ")
    if (sender.isNotEmpty()) NessieValueRow(newsletterCopy(session, "preview.from"), sender)
    NessiePageHeader(subject, subtitle = intro)
    val sent = campaign.optJSONObject("sendContext")
    val language = sent?.text("language") ?: newsletterCopy(session, "native.languageCode")
    val team = session.route.teams.firstOrNull { it.id == session.route.team }
    val preview = readPage(listOf(document, subject, intro, sent, language, assets), actions.version) {
        val postal = sent?.text("postalAddress") ?: session.get("$newsletterApi/settings").text("postalAddress")
        val context = newsletterPreviewAssets(session, document, assets, sent)
            .put("language", language).put("subject", subject).put("previewText", intro)
            .put("teamName", sent?.text("teamName") ?: team?.conversationLabel().orEmpty())
            .put("postalAddress", postal)
        val html = session.render("email", document, context) as String
        require(html.isNotBlank())
        newsletterPreviewArtwork(html, document.obj("root").obj("props"), session.route.adminOrigin)
    }
    val html = preview.value
    when {
        preview.failed -> {
            NessieErrorState(session.copy("Try again"), onRetry = actions::refresh, layout = NessieStateLayout.Inline)
            NewsletterBlockPreview(document.rows("content"))
        }
        html == null -> NessieSpinner(label = session.copy("Loading…"))
        else -> BoxWithConstraints(Modifier.fillMaxWidth()) {
            var phone by remember(campaign.id) { mutableStateOf<Boolean?>(null) }
            val narrow = phone ?: (maxWidth < 600.dp)
            Column {
                NessieSegmentedControl(newsletterCopy(session, "preview.widthLabel"), narrow, { phone = it },
                    listOf(NessieOption(true, newsletterCopy(session, "preview.width.phone")),
                        NessieOption(false, newsletterCopy(session, "preview.width.desktop"))))
                key(narrow) {
                    // Measure the email at the requested viewport even inside a narrower pane.
                    val viewport = Modifier.horizontalScroll(rememberScrollState()).width(if (narrow) 360.dp else 640.dp)
                    NativeEmailBody(session, html, viewport)
                }
            }
        }
    }
}

private fun newsletterPlain(html: String) = Html.fromHtml(html, Html.FROM_HTML_MODE_LEGACY).toString().trimEnd()

@Composable
private fun NewsletterBlockPreview(blocks: List<JSONObject>) {
    for (block in blocks) {
        val type = block.text("type")
        val props = block.obj("props")
        val values = if (type == "Text") listOf(newsletterPlain(props.text("html"))) else
            listOf("eyebrow", "title", "heading", "text", "caption", "alt", "description", "label").map(props::text)
        values.filter(String::isNotBlank).forEach { PageNote(it) }
        for (slot in newsletterChildren(type, props)) NewsletterBlockPreview(props.rows(slot))
    }
}
