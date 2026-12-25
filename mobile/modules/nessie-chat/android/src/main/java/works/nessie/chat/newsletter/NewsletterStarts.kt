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
    if (read.failed) NessieErrorState(label("designs.failed"), onRetry = actions::refresh)
    val catalogue = read.value?.first ?: JSONObject()
    val designs = read.value?.second.orEmpty()
    val brand = read.value?.third ?: JSONObject()
    fun choose(source: String) {
        if (source != start.source) change(NewsletterStart(source, brand = brand))
    }
    var browsing by remember { mutableStateOf(false) }
    if (browsing) {
        NewsletterDesignStore(session, actions, designs, catalogue, brand, start, { browsing = false }) {
            browsing = false
            change(it)
        }
        return
    }
    NessiePageMargin { NessieText(label("new.startFrom"), role = NessieTextRole.LabelStrong) }
    val layouts = catalogue.newsletterItems("layouts").map { it.toString() }
    NewsletterStartRow(session, label("new.tabs.layouts"), buildList {
        layouts.firstOrNull()?.let { add(newsletterBlankTile(session, it)) }
        for (id in layouts) add(newsletterOwnTile(session, "layout/$id", label("layouts.names.$id")))
        for (id in catalogue.newsletterItems("presets")) {
            add(newsletterOwnTile(session, "preset/$id", label("templates.names.$id")))
        }
    }, start.source, ::choose)
    val chosen = designs.find { "design/${it.id}" == start.source }
    if (chosen != null) {
        val words = readPage("design-colours" to start.source + start.palette, actions.version) {
            newsletterSchemeWords(session, chosen.id, start.palette, brand)
        }.value.orEmpty()
        NewsletterDesignRow(session, start, chosen, words)
    }
    if (designs.isNotEmpty()) PageButton(
        if (chosen == null) newsletterCount(session, "designs.browse", designs.size) else label("designs.browseAgain"),
    ) { browsing = true }
    val saved = remember(templates) {
        templates.map { template ->
            val content = template.obj("content")
            val version = content.toString().hashCode().toString()
            NewsletterTile("t/${template.id}", template.clientMarketingLabel(), version) {
                NewsletterEmail(content)
            }
        }
    }
    NewsletterStartRow(session, label("new.yourTemplates"), saved, start.source, ::choose)
    templates.find { "t/${it.id}" == start.source }?.let { template ->
        var confirm by remember(template.id) { mutableStateOf(false) }
        PageButton(label("actions.delete"), actions.busy == null) { confirm = true }
        val name = template.clientMarketingLabel()
        NessieConfirm(confirm, newsletterCopy(session, "template.deleteTitle", "name" to name),
            label("actions.delete"), label("actions.cancel"), onConfirm = {
                confirm = false
                actions.newsletter(session, "delete-template") {
                    session.exchange("$newsletterApi/templates/${segment(template.id)}", "DELETE",
                        clientMarketingBody("delete" to true))
                    change(NewsletterStart())
                    actions.refresh()
                }
            }, onDismiss = { confirm = false }, message = label("template.deleteBody"))
    }
    val written = campaigns.filter { it.optBoolean("hasContent") }.map { campaign ->
        NewsletterTile("c/${campaign.id}", campaign.clientMarketingLabel(), campaign.text("updatedAt")) {
            val row = session.get("$newsletterApi/campaigns/${segment(campaign.id)}")
            NewsletterEmail(row.getJSONObject("content"), row.optJSONObject("sendContext"))
        }
    }
    NewsletterStartRow(session, label("new.pastCampaign"), written, start.source, ::choose)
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
        actions.newsletter(session, "replace") {
            val rendered = start.materialize(session)
            val document = when (rendered.text("kind")) {
                "template" -> templates.first { it.id == rendered.text("templateId") }.getJSONObject("content")
                "campaign" -> session.get("$newsletterApi/campaigns/${segment(rendered.text("campaignId"))}")
                    .getJSONObject("content")
                else -> rendered.getJSONObject("document")
            }
            apply(rendered.put("document", document))
            show = false
        }
    }
}
