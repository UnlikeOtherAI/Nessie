package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal fun JSONObject.newsletterItems(key: String): List<Any> {
    val items = optJSONArray(key) ?: return emptyList()
    return List(items.length()) { items.get(it) }
}

internal fun PageSession.newsletterWords() = JSONObject().apply {
    for (key in listOf("answer", "button", "caption", "heading", "label", "month", "name", "question", "role", "text"))
        put(key, newsletterCopy(this@newsletterWords, "builder.placeholders.$key"))
    put("itemHeading", newsletterCopy(this@newsletterWords, "layouts.copy.itemHeading"))
    put("itemCaption", newsletterCopy(this@newsletterWords, "layouts.copy.caption"))
}

internal data class NewsletterStart(
    val source: String = "", val palette: String = "", val font: Int = 0,
    val pictures: String = "each", val brand: JSONObject = JSONObject(),
) {
    suspend fun materialize(session: PageSession): JSONObject {
        val id = source.substringAfter('/')
        val words = session.newsletterWords()
        val document = when (source.substringBefore('/')) {
            "layout" -> session.render("layoutDocument", id, words)
            "preset" -> {
                val copy = JSONObject()
                for (name in listOf("announcement", "event", "monthlyDigest", "plainLetter", "productUpdate")) {
                    val fields = JSONObject()
                    for (field in listOf("body", "button", "heading", "second"))
                        fields.put(field, newsletterCopy(session, "templates.copy.$name.$field"))
                    copy.put(name, fields)
                }
                session.render("presetDocument", id, copy, words)
            }
            "design" -> return session.render("design", id, clientMarketingBody(
                "fonts" to font, "palette" to palette, "pictures" to pictures,
            ), brand, newsletterCopy(session, "native.languageCode")) as JSONObject
            "t" -> return clientMarketingBody("kind" to "template", "templateId" to id)
            "c" -> return clientMarketingBody("kind" to "campaign", "campaignId" to id)
            else -> return clientMarketingBody("kind" to "blank")
        }
        return clientMarketingBody("document" to document)
    }
}

@Composable
internal fun NewsletterStartPicker(
    session: PageSession, actions: PageActions, templates: List<JSONObject>, campaigns: List<JSONObject>,
    start: NewsletterStart, change: (NewsletterStart) -> Unit,
) {
    fun label(key: String) = newsletterCopy(session, key)
    val read = readPage("designs", actions.version) {
        val catalogue = session.render("catalogue") as JSONObject
        val designs = (session.render("designList", label("native.languageCode")) as JSONArray).rows()
        Triple(catalogue, designs, session.get("$newsletterApi/settings").obj("brand"))
    }
    if (read.failed) NessieErrorState(label("campaign.notFound"), onRetry = actions::refresh)
    val catalogue = read.value?.first ?: JSONObject()
    val designs = read.value?.second.orEmpty()
    val brand = read.value?.third ?: JSONObject()
    val choices = listOf("" to label("new.blank")) +
        catalogue.newsletterItems("layouts").map { "layout/$it" to label("layouts.names.$it") } +
        catalogue.newsletterItems("presets").map { "preset/$it" to label("templates.names.$it") } +
        designs.map { "design/${it.id}" to it.clientMarketingLabel() } +
        templates.map { "t/${it.id}" to it.clientMarketingLabel() } +
        campaigns.filter { it.optBoolean("hasContent") }.map { "c/${it.id}" to it.clientMarketingLabel() }
    ClientMarketingChoice(label("new.startFrom"), start.source, choices) { source ->
        val design = designs.find { "design/${it.id}" == source }
        change(NewsletterStart(source, design?.optJSONArray("palettes")?.optString(0).orEmpty(),
            pictures = brand.text("industry").ifEmpty { "each" }, brand = brand))
    }
    designs.find { "design/${it.id}" == start.source }?.let { design ->
        PageNote(design.text("summary"))
        ClientMarketingChoice(label("designs.colours"), start.palette,
            design.newsletterItems("palettes").mapIndexed { index, value ->
                value.toString() to newsletterCopy(session, "designs.colourScheme", "number" to index + 1)
            }) { change(start.copy(palette = it)) }
        ClientMarketingChoice(label("designs.fonts"), start.font.toString(),
            design.newsletterItems("fonts").mapIndexed { index, value -> index.toString() to value.toString() }) {
            change(start.copy(font = it.toInt()))
        }
        ClientMarketingChoice(label("designs.pictures"), start.pictures, buildList {
            add("each" to label("designs.picturesEach"))
            if (brand.obj("ownPictures").length() > 0) add("own" to label("designs.picturesOwn"))
            for (item in catalogue.newsletterItems("industries")) add(item.toString() to label("designs.industries.$item"))
        }) { change(start.copy(pictures = it)) }
    }
    templates.find { "t/${it.id}" == start.source }?.let { template ->
        var confirm by remember(template.id) { mutableStateOf(false) }
        PageButton(label("actions.delete"), actions.busy == null) { confirm = true }
        NessieConfirm(confirm, newsletterCopy(session, "template.deleteTitle", "name" to template.clientMarketingLabel()),
            label("actions.delete"), label("actions.cancel"), onConfirm = {
                confirm = false
                actions.submit("delete-template", label("errors.notSaved")) {
                    session.exchange("$newsletterApi/templates/${segment(template.id)}", "DELETE",
                        clientMarketingBody("delete" to true))
                    change(NewsletterStart())
                    actions.refresh()
                }
            }, onDismiss = { confirm = false }, message = label("template.deleteBody"))
    }
}

@Composable
internal fun NewsletterReplaceContent(
    session: PageSession, actions: PageActions, apply: (JSONObject) -> Unit,
) {
    fun label(key: String) = newsletterCopy(session, key)
    var show by remember { mutableStateOf(false) }
    PageButton(label("startEmail.title"), actions.busy == null) { show = !show }
    if (!show) return
    val read = readPage("newsletter-start", actions.version) {
        session.get("$newsletterApi/templates").rows("templates") to
            session.get("$newsletterApi/campaigns").rows("campaigns")
    }
    if (read.failed) NessieErrorState(label("campaign.notFound"), onRetry = actions::refresh)
    val (templates, campaigns) = read.value ?: return
    var selection by remember { mutableStateOf(NewsletterStart()) }
    NewsletterStartPicker(session, actions, templates, campaigns, selection) { selection = it }
    PageButton(label("startEmail.open"), selection.source.isNotEmpty() && actions.busy == null) {
        val start = selection
        actions.submit("replace", label("errors.notSaved")) {
            val rendered = start.materialize(session)
            val document = when (rendered.text("kind")) {
                "template" -> templates.first { it.id == rendered.text("templateId") }.getJSONObject("content")
                "campaign" -> session.get("$newsletterApi/campaigns/${segment(rendered.text("campaignId"))}").getJSONObject("content")
                else -> rendered.getJSONObject("document")
            }
            apply(rendered.put("document", document))
            show = false
        }
    }
}
