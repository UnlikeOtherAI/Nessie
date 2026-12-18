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
        val name = folder.text("label").ifEmpty { folder.text("name") }
        if (name.isNotEmpty()) PageNote(name)
        PageButton(label("settings.pictures.choose")) { choosing = !choosing }
        if (choosing) {
            val spaces = readPage("newsletter-spaces", actions.version) {
                session.page("/api/v1/knowledge/spaces").rows("data")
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
    NessieSection(title = label("designs.brand.title")) {
        ClientMarketingChoice(label("designs.brand.trade"), brand.text("industry"),
            listOf("" to label("designs.brand.tradeNone")) + listOf("beauty", "business", "construction", "education",
                "events", "fashion", "fitness", "food", "health", "property", "technology", "travel").map {
                it to label("designs.industries.$it")
            }) { save("brand", clientMarketingBody("industry" to it.ifEmpty { null })) }
        var social by remember { mutableStateOf(false) }
        PageButton(label("designs.brand.pages")) { social = !social }
        if (social) NewsletterSocialLinks(session, brand, actions) { save("brand", clientMarketingBody("socialLinks" to it)) }
    }
    NewsletterChallengeSettings(session, settings.obj("challenge"), actions, save)
}

@Composable
private fun NewsletterSocialLinks(session: PageSession, brand: JSONObject, actions: PageActions,
    change: (JSONArray) -> Unit) {
    fun label(key: String) = newsletterCopy(session, key)
    val links = brand.rows("socialLinks")
    for ((index, link) in links.withIndex()) key(index, link.text("network")) {
        NewsletterSavedField(session, "builder.fields.profileUrl", link.text("url"), 2000, actions) {
            change(JSONArray(links.toMutableList().apply { set(index, JSONObject(link.toString()).put("url", it)) }))
        }
        PageButton(label("builder.actions.remove"), actions.busy == null) {
            change(JSONArray(links.toMutableList().apply { removeAt(index) }))
        }
    }
    if (links.size < 12) {
        var network by remember { mutableStateOf("website") }
        var address by remember { mutableStateOf("") }
        ClientMarketingChoice(label("designs.brand.network"), network,
            listOf("website", "facebook", "instagram", "linkedin", "youtube", "x").map { it to it }) { network = it }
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
