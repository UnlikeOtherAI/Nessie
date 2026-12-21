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
) {
    val initial = campaign.optJSONObject("content")
    if (initial == null) {
        NessieErrorState(newsletterCopy(session, "campaign.notFound"), onRetry = actions::refresh)
        return
    }
    val readOnly = campaign.text("status") != "draft" || session.uri.getQueryParameter("preview") == "1"
    var document by remember(path) { mutableStateOf(initial) }
    var revision by remember(path) { mutableIntStateOf(campaign.optInt("contentRevision")) }
    var savedDocument by remember(path) { mutableStateOf(initial.toString()) }
    var savedSubject by remember(path) { mutableStateOf(campaign.text("subject")) }
    var savedIntro by remember(path) { mutableStateOf(campaign.text("previewText")) }
    var subject by remember(path) { mutableStateOf(savedSubject) }
    var intro by remember(path) { mutableStateOf(savedIntro) }
    var history by remember(path) { mutableStateOf(emptyList<NewsletterDraft>()) }
    var future by remember(path) { mutableStateOf(emptyList<NewsletterDraft>()) }
    var preview by remember(path) { mutableStateOf(readOnly) }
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
        if (actions.busy == null) replace(draft().copy(document = next))
    }
    val dirty = savedDocument != document.toString() || savedSubject != subject || savedIntro != intro
    fun save(done: Boolean, asTemplate: Boolean = false) {
        val snapshot = document
        val proposedSubject = subject
        val proposedIntro = intro
        val templateName = template.trim()
        actions.submit("save", label("errors.notSaved")) {
            if (savedDocument != snapshot.toString()) {
                val next = session.exchange("$path/content", "PUT", clientMarketingBody(
                    "baseRevision" to revision, "content" to snapshot,
                )).getJSONObject("data")
                require(next.has("contentRevision"))
                revision = next.getInt("contentRevision")
                savedDocument = snapshot.toString()
            }
            if (savedSubject != proposedSubject || savedIntro != proposedIntro) {
                val updated = session.exchange(path, "PATCH", clientMarketingBody(
                    "subject" to proposedSubject, "previewText" to proposedIntro,
                )).getJSONObject("data")
                savedSubject = updated.text("subject")
                savedIntro = updated.text("previewText")
                if (subject == proposedSubject) subject = savedSubject
                if (intro == proposedIntro) intro = savedIntro
            }
            if (asTemplate) {
                session.post("$newsletterApi/templates", clientMarketingBody(
                    "name" to templateName, "content" to snapshot,
                ))
                template = ""
            }
            if (done) session.open("$newsletterHome/campaigns/$id")
        }
    }
    val assets = if (!readOnly || campaign.optJSONObject("sendContext") == null && preview) {
        NewsletterContentAssets(session, actions, allowUpload = !readOnly)
    } else emptyList()
    if (!readOnly && NewsletterDesigner(session, draft(), assets, actions.busy == null, ::replace)) return
    if (!readOnly) NessieSwitchRow(label("actions.preview"), preview, { preview = it })
    if (preview) {
        NewsletterPreview(session, campaign, document, subject, intro, assets, actions)
    }
    if (readOnly) return
    if (!preview) {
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
    PageButton(label("native.save"), dirty && actions.busy == null) { save(false) }
    PageButton(label("builder.done"), actions.busy == null) { save(true) }
    ClientMarketingField(label("template.name"), template, { template = it.take(120) })
    PageButton(label("builder.saveTemplate"), template.isNotBlank() && actions.busy == null) { save(false, true) }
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
