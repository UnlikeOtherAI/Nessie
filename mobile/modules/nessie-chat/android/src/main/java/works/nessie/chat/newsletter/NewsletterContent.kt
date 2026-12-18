package works.nessie.chat

import android.text.Html
import android.text.TextUtils
import androidx.compose.runtime.*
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
    var history by remember(path) { mutableStateOf(emptyList<JSONObject>()) }
    var future by remember(path) { mutableStateOf(emptyList<JSONObject>()) }
    var preview by remember(path) { mutableStateOf(readOnly) }
    var template by remember(path) { mutableStateOf("") }
    fun label(key: String) = newsletterCopy(session, key)
    fun edit(next: JSONObject) {
        if (actions.busy == null) {
            history = (history + document).takeLast(40)
            future = emptyList()
            document = next
        }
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
    if (!readOnly) NessieSwitchRow(label("actions.preview"), preview, { preview = it })
    if (preview) {
        NessiePageHeader(subject, subtitle = intro)
        NewsletterBlockPreview(document.rows("content"))
    }
    if (readOnly) return
    if (!preview) {
        ClientMarketingField(label("setup.subjectLine"), subject, { subject = it.take(200) })
        ClientMarketingField(label("setup.previewText"), intro, { intro = it.take(200) })
        PageButton(label("builder.undo"), history.isNotEmpty() && actions.busy == null) {
            future = future + document
            document = history.last()
            history = history.dropLast(1)
        }
        PageButton(label("builder.redo"), future.isNotEmpty() && actions.busy == null) {
            history = history + document
            document = future.last()
            future = future.dropLast(1)
        }
        NewsletterContentStyle(session, document.obj("root").obj("props")) { style ->
            edit(JSONObject(document.toString()).put("root", clientMarketingBody("props" to style)))
        }
        val assets = NewsletterContentAssets(session, actions)
        NewsletterContentBlocks(session, document.rows("content"), assets) {
            edit(JSONObject(document.toString()).put("content", JSONArray(it)))
        }
    }
    PageButton(label("native.save"), dirty && actions.busy == null) { save(false) }
    PageButton(label("builder.done"), actions.busy == null) { save(true) }
    ClientMarketingField(label("template.name"), template, { template = it.take(120) })
    PageButton(label("builder.saveTemplate"), template.isNotBlank() && actions.busy == null) { save(false, true) }
}

@Composable
private fun NewsletterContentStyle(session: PageSession, style: JSONObject, change: (JSONObject) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    PageButton(newsletterCopy(session, "builder.style.title")) { expanded = !expanded }
    if (!expanded) return
    for ((key, label) in listOf("fontFamily" to "font", "headingFontFamily" to "headingFont",
        "accentColor" to "accentColor", "backgroundColor" to "backgroundColor",
        "cardColor" to "cardColor", "textColor" to "textColor")) {
        ClientMarketingField(newsletterCopy(session, "builder.style.$label"), style.text(key), { value ->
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

private val newsletterTextProps = mapOf(
    "text" to "text", "html" to "text", "heading" to "heading", "title" to "title", "label" to "label",
    "url" to "link", "link" to "link", "alt" to "alt", "caption" to "caption", "color" to "color",
    "eyebrow" to "eyebrow", "name" to "name", "role" to "role", "code" to "code", "month" to "month",
    "description" to "description", "quote" to "quotation", "buttonLabel" to "buttonLabel",
    "buttonUrl" to "buttonUrl", "note" to "note", "price" to "price", "period" to "period",
)

@Composable
private fun NewsletterContentBlocks(
    session: PageSession,
    blocks: List<JSONObject>,
    pictures: List<JSONObject>,
    change: (List<JSONObject>) -> Unit,
) {
    for ((index, block) in blocks.withIndex()) key(block.obj("props").text("id")) {
        val type = block.text("type")
        val props = block.obj("props")
        fun update(name: String, value: Any) {
            val next = JSONObject(block.toString()).put("props", JSONObject(props.toString()).put(name, value))
            change(blocks.toMutableList().apply { set(index, next) })
        }
        var open by remember { mutableStateOf(false) }
        ClientMarketingLink(newsletterBlockName(session, type)) { open = !open }
        if (open) {
            for ((name, label) in newsletterTextProps) if (props.has(name)) {
                if (name == "html") {
                    val html = props.text(name)
                    var draft by remember { mutableStateOf(newsletterPlain(html)) }
                    ClientMarketingField(newsletterCopy(session, "builder.fields.$label"), draft, { draft = it }, true)
                    if (draft != newsletterPlain(html)) PageButton(newsletterCopy(session, "native.save")) {
                        update(name, draft.lineSequence().joinToString("") { "<p>${TextUtils.htmlEncode(it)}</p>" })
                    }
                } else ClientMarketingField(newsletterCopy(session, "builder.fields.$label"), props.text(name), {
                    update(name, it)
                })
            }
            if (type == "Picture") ClientMarketingChoice(newsletterCopy(session, "builder.settings.choosePicture"),
                props.text("pictureId"), pictures.clientMarketingOptions()) { update("pictureId", it) }
            if (props.has("align")) ClientMarketingChoice(newsletterCopy(session, "builder.fields.align"),
                props.text("align"), listOf("left", "center", "right").map {
                    it to newsletterCopy(session, "builder.choices.align.$it")
                }) { update("align", it) }
            for (slot in newsletterChildren(type, props)) key(slot) {
                NewsletterContentBlocks(session, props.rows(slot), pictures) { update(slot, JSONArray(it)) }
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
    val types = listOf("Heading", "Text", "Button", "Divider", "Spacer") +
        if (pictures.isEmpty()) emptyList() else listOf("Picture")
    ClientMarketingChoice(newsletterCopy(session, "builder.addBlock"), "",
        types.map { it to newsletterBlockName(session, it) }) { type ->
        val props = clientMarketingBody("id" to UUID.randomUUID().toString())
        when (type) {
            "Heading" -> props.put("align", "left").put("level", "h2")
                .put("text", newsletterCopy(session, "builder.placeholders.heading"))
            "Text" -> props.put("html", "<p>${TextUtils.htmlEncode(newsletterCopy(session, "builder.placeholders.text"))}</p>")
            "Button" -> props.put("align", "left").put("label", newsletterCopy(session, "builder.placeholders.button"))
                .put("url", "")
            "Spacer" -> props.put("height", "md")
            "Picture" -> props.put("align", "center").put("width", "full").put("alt", "")
                .put("link", "").put("pictureId", pictures.first().id)
        }
        change(blocks + clientMarketingBody("type" to type, "props" to props))
    }
}

private fun newsletterCopyBlock(block: JSONObject): JSONObject {
    val props = JSONObject(block.obj("props").toString()).put("id", UUID.randomUUID().toString())
    for (slot in newsletterChildren(block.text("type"), props)) {
        props.put(slot, JSONArray(props.rows(slot).map(::newsletterCopyBlock)))
    }
    return clientMarketingBody("type" to block.text("type"), "props" to props)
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
