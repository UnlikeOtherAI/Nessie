package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun NewsletterTeamOptions(session: PageSession, settings: JSONObject, actions: PageActions,
    save: (String, Any?) -> Unit) {
    fun label(key: String) = newsletterCopy(session, key)
    val folder = settings.obj("picturesFolder")
    var choosing by remember { mutableStateOf(false) }
    var space by remember { mutableStateOf(folder.text("spaceId")) }
    NessieSection(title = label("settings.pictures.title")) {
        val name = folder.text("path")
        PageNote(name.ifEmpty { label("settings.pictures.none") })
        PageButton(label("settings.pictures.choose")) { choosing = !choosing }
        if (choosing) {
            val spaces = readPage("newsletter-spaces", actions.version) {
                val result = mutableListOf<JSONObject>()
                val seen = mutableSetOf<String>()
                var cursor = ""
                do {
                    val page = session.page(clientMarketingQuery("/api/v1/knowledge/spaces",
                        "limit" to "100", "cursor" to cursor))
                    result.addAll(page.rows("data"))
                    cursor = page.obj("meta").text("nextCursor")
                } while (cursor.isNotEmpty() && seen.add(cursor))
                result.distinctBy { it.id }
            }
            if (spaces.failed) NessieErrorState(label("campaign.notFound"), onRetry = actions::refresh)
            ClientMarketingChoice(label("settings.pictures.choose"), space, spaces.value.orEmpty().clientMarketingOptions()) {
                space = it
            }
            if (segment(space).isNotEmpty()) {
                val folders = readPage("newsletter-folders" to space, actions.version) {
                    session.page("/api/v1/knowledge/spaces/${segment(space)}/page-summaries").rows("data")
                        .filter { it.text("kind") == "folder" }
                }
                if (folders.failed) NessieErrorState(label("campaign.notFound"), onRetry = actions::refresh)
                ClientMarketingChoice(label("settings.pictures.choose"), folder.text("pageId"),
                    listOf("" to label("settings.pictures.none")) + folders.value.orEmpty().clientMarketingOptions()) {
                    save("picturesFolder", if (it.isEmpty()) null else clientMarketingBody("spaceId" to space, "pageId" to it))
                }
            }
            if (!settings.isNull("picturesFolder")) {
                PageButton(label("settings.pictures.none"), actions.busy == null) { save("picturesFolder", null) }
            }
        }
    }
    val brand = settings.obj("brand")
    val catalogue = readPage("brand-options", actions.version) { session.render("catalogue") as JSONObject }
    if (catalogue.failed) NessieErrorState(label("campaign.notFound"), onRetry = actions::refresh)
    NessieSection(title = label("designs.brand.title")) {
        catalogue.value?.let { choices ->
            val industries = choices.newsletterItems("industries").filterIsInstance<String>()
            ClientMarketingChoice(label("designs.brand.trade"), brand.text("industry"),
                listOf("" to label("designs.brand.tradeNone")) + industries.map {
                    it to label("designs.industries.$it")
                }) { save("brand", clientMarketingBody("industry" to it.ifEmpty { null })) }
        }
        var social by remember { mutableStateOf(false) }
        PageButton(label("designs.brand.pages")) { social = !social }
        if (social) {
            val networks = catalogue.value?.obj("choices")?.newsletterItems("network").orEmpty().filterIsInstance<String>()
            NewsletterSocialLinks(session, brand, actions, networks) { save("brand", clientMarketingBody("socialLinks" to it)) }
        }
        var pictures by remember { mutableStateOf(false) }
        PageButton(label("designs.brand.pictures")) { pictures = !pictures }
        if (pictures) {
            val spaceId = segment(folder.text("spaceId"))
            val parent = folder.text("pageId")
            if (spaceId.isEmpty() || segment(parent).isEmpty()) PageNote(label("designs.brand.picturesNoFolder"))
            else {
                val files = newsletterFolderPictures(session, actions, spaceId, parent)
                val current = brand.obj("ownPictures")
                for (slot in catalogue.value?.newsletterItems("slots").orEmpty().filterIsInstance<String>()) key(slot) {
                    val title = newsletterCopy(session, "designs.brand.places." + slot.substringBefore('-'),
                        "number" to slot.substringAfterLast('-', ""))
                    NewsletterBrandPicture(session, title, folder, files, current.text(slot),
                        actions::refresh) { file ->
                        val next = JSONObject(current.toString())
                        if (file.isEmpty()) next.remove(slot) else next.put(slot, file)
                        save("brand", clientMarketingBody("ownPictures" to next))
                    }
                }
            }
        }
    }
    NewsletterChallengeSettings(session, settings.obj("challenge"), actions, save)
}

@Composable
private fun NewsletterSocialLinks(session: PageSession, brand: JSONObject, actions: PageActions, networks: List<String>,
    change: (JSONArray) -> Unit) {
    fun label(key: String) = newsletterCopy(session, key)
    val links = brand.rows("socialLinks")
    for ((index, link) in links.withIndex()) key(index, link.text("network")) {
        NessieListRow(link.text("network").replaceFirstChar(Char::titlecase),
            leading = NessieRowLeading.Mark(socialNetworkMark(link.text("network"))))
        NewsletterSavedField(session, "builder.fields.profileUrl", link.text("url"), 2000, actions) {
            change(JSONArray(links.toMutableList().apply { set(index, JSONObject(link.toString()).put("url", it)) }))
        }
        PageButton(label("builder.actions.remove"), actions.busy == null) {
            change(JSONArray(links.toMutableList().apply { removeAt(index) }))
        }
    }
    if (links.size < 12 && networks.isNotEmpty()) {
        var network by remember { mutableStateOf(networks.first()) }
        var address by remember { mutableStateOf("") }
        ClientMarketingChoice(label("designs.brand.network"), network,
            networks.map { it to it.replaceFirstChar(Char::titlecase) }) { network = it }
        ClientMarketingField(label("builder.fields.profileUrl"), address, { address = it.take(2000) })
        PageButton(label("designs.brand.addPage"), address.isNotBlank() && actions.busy == null) {
            change(JSONArray(links + clientMarketingBody("network" to network, "url" to address.trim())))
            address = ""
        }
    }
}

@Composable
private fun NewsletterChallengeSettings(session: PageSession, configured: JSONObject, actions: PageActions,
    save: (String, Any?) -> Unit) {
    fun label(key: String) = newsletterCopy(session, "settings.challenge.$key")
    var provider by remember(configured.text("provider")) { mutableStateOf(configured.text("provider")) }
    var site by remember(configured.text("siteKey")) { mutableStateOf(configured.text("siteKey")) }
    var secret by remember(configured.toString(), provider) { mutableStateOf("") }
    var remove by remember { mutableStateOf(false) }
    SecretOnScreen(secret.isNotEmpty())
    NessieSection(title = label("title")) {
        ClientMarketingChoice(label("provider"), provider,
            listOf("" to label("none")) + listOf("turnstile", "hcaptcha").map { it to label("providers.$it") }) {
            provider = it
        }
        if (provider.isNotEmpty()) {
            ClientMarketingField(label("siteKey"), site, { site = it })
            NessiePageMargin {
                NessieFormField(label("secret")) {
                    NessieTextField(secret, { secret = it }, label("secret"), isSecure = true,
                        enabled = actions.busy == null)
                }
            }
            if (configured.optBoolean("secretSet")) PageNote(label("secretHeld"))
        }
        val valid = if (provider.isEmpty()) configured.length() > 0 else site.isNotBlank() &&
            (secret.isNotBlank() || configured.optBoolean("secretSet") && configured.text("provider") == provider)
        PageButton(label("save"), valid && actions.busy == null) {
            if (provider.isEmpty()) remove = true
            else {
                val value = clientMarketingBody("provider" to provider, "siteKey" to site.trim())
                if (secret.isNotBlank()) value.put("secret", secret.trim())
                save("challenge", value)
                secret = ""
            }
        }
    }
    NessieConfirm(isPresented = remove, title = label("save"), confirmTitle = label("none"),
        cancelTitle = newsletterCopy(session, "actions.cancel"), onDismiss = { remove = false },
        onConfirm = { save("challenge", null) })
}
