package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Locale

internal const val formsHome = "/comms/contact-forms"
internal const val signupHome = "/comms/newsletter/forms"
private const val signupApi = "$clientMarketingApi/newsletter"
private val formsLanguages = listOf("en-GB", "en-US", "cs", "de", "es", "fr", "it").map { tag ->
    val locale = Locale.forLanguageTag(tag)
    tag to locale.getDisplayName(locale)
}

@Composable
internal fun FormsPage(session: PageSession) {
    if (!session.clientMarketingScope()) return
    val parts = session.uri.pathSegments
    val signup = parts.getOrNull(1) == "newsletter"
    val home = if (signup) signupHome else formsHome
    val root = if (signup) "$signupApi/forms" else "$clientMarketingApi/contact-forms"
    val identifier = segment(parts.getOrNull(if (signup) 3 else 2).orEmpty())
    if (signup && identifier.isEmpty() && session.uri.getQueryParameter("new") != "1") {
        PageRedirect(session, "/comms/newsletter?tab=forms")
        return
    }
    val tab = session.uri.getQueryParameter("tab") ?: "form"
    val actions = rememberActions()
    val title = if (signup) session.copy.text("ClientsNewsletter", "home.titles.forms") else formsCopy(session, "title")
    val failure = formsCopy(session, "loadFailedOne")
    val read = readPage(session.route.address, actions.version) { session.get(
        if (identifier.isEmpty()) root else "$root/$identifier",
    ) }
    ClientMarketingScreen(session, title, failure, actions, read) {
        val form = read.value ?: return@ClientMarketingScreen
        if (identifier.isEmpty()) {
            var creating by remember { mutableStateOf(session.uri.getQueryParameter("new") == "1") }
            PageButton(formsCopy(session, "newForm"), actions.busy == null) { creating = !creating }
            if (creating) FormCreate(session, signup, actions)
            val rows = form.rows("forms")
            if (rows.isEmpty() && !creating) NessieEmptyState(formsCopy(session, "firstTime.title"))
            if (signup) NessieSection {
                for (row in rows) ClientMarketingLink(row.clientMarketingLabel(), row.text("title")) {
                    session.open("$home/${segment(row.id)}")
                }
            } else ContactFormList(session, rows, actions)
        } else {
            val path = "$root/$identifier"
            val personTab = if (signup) "signups" else "messages"
            NessiePageHeader(form.clientMarketingLabel())
            val blocked = form.text("blocked")
            PageNote(when {
                blocked.isNotEmpty() && signup -> newsletterCopy(session, "forms.blocked.$blocked")
                blocked.isNotEmpty() -> formsCopy(session, "blocked.noList")
                signup -> newsletterCopy(session, "forms.status.open")
                else -> formsCopy(session, "status.open")
            })
            FormStanding(session, form, signup)
            NessiePageMargin {
                NessieSegmentedControl(formsCopy(session, "tabsLabel"), tab, {
                    session.open(clientMarketingQuery("$home/$identifier", "tab" to it))
                }, listOf("form", "embed", personTab).map {
                    NessieOption(it, if (signup) session.copy.text("ClientsNewsletter", "forms.tabs.$it")
                    else formsCopy(session, "tabs.$it"))
                })
            }
            when (tab) {
                personTab -> if (signup) NewsletterPeople(session, path, true, form.optJSONObject("counts"), actions)
                    else FormSubmissions(session, path, form, actions)
                "embed" -> FormPublication(session, form, signup, actions)
                else -> FormEditor(session, path, form, signup, actions)
            }
            var deleting by remember(path) { mutableStateOf(false) }
            PageButton(formsCopy(session, "actions.delete"), actions.busy == null) { deleting = true }
            NessieConfirm(
                isPresented = deleting,
                title = session.copy.text(if (signup) "ClientsNewsletter" else "ClientsForms",
                    if (signup) "forms.delete.title" else "delete.title", "name" to form.clientMarketingLabel()),
                message = if (signup) newsletterCopy(session, "forms.delete.body")
                else formsCopy(session, "delete.body"),
                confirmTitle = formsCopy(session, "actions.delete"),
                cancelTitle = formsCopy(session, "actions.cancel"),
                onDismiss = { deleting = false },
                onConfirm = {
                    actions.form(session, signup, "delete") {
                        session.exchange(path, "DELETE", clientMarketingBody("delete" to true))
                        session.open(if (signup) "/comms/newsletter?tab=forms" else home)
                    }
                },
            )
        }
    }
}

internal fun formsCopy(session: PageSession, key: String) = session.copy.text("ClientsForms", key)

/** Route preferences never grant access to a list. An explicit choice, including
 * clearing the preselection, takes precedence over the entry point. */
internal fun newsletterAudience(requested: String, chosen: String?, options: List<Pair<String, String>>) =
    (chosen ?: requested).takeIf { id -> options.any { it.first == id } }.orEmpty()

@Composable
internal fun FormCreate(session: PageSession, signup: Boolean, actions: PageActions) {
    val root = if (signup) "$signupApi/forms" else "$clientMarketingApi/contact-forms"
    val home = if (signup) signupHome else formsHome
    val lists = readPage(root, actions.version) { session.get("$clientMarketingApi/contact-lists").rows("lists") }
    var name by remember { mutableStateOf("") }
    var chosen by remember(session.route.address) { mutableStateOf<String?>(null) }
    val options = lists.value.orEmpty().filter { signup || it.optBoolean("consentRequired") }.clientMarketingOptions()
    val list = newsletterAudience(if (signup) session.clientsParam("list") else "", chosen, options)
    var language by remember {
        mutableStateOf(if (signup) newsletterCopy(session, "native.languageCode") else session.copy.locale.toLanguageTag())
    }
    fun label(key: String) = if (signup) newsletterCopy(session, "forms.new.$key") else formsCopy(session, "new.$key")
    if (lists.failed) NessieErrorState(formsCopy(session, "loadFailedOne"), onRetry = actions::refresh)
    ClientMarketingField(if (signup) newsletterCopy(session, "new.name") else formsCopy(session, "new.name"), name, { name = it.take(120) })
    ClientMarketingChoice(label("language"), language, formsLanguages) { language = it }
    ClientMarketingChoice(label("list"), list, listOf("" to label("ownListUnnamed")) + options) { chosen = it }
    PageButton(label("create"), lists.value != null && !lists.failed && !lists.loading && name.isNotBlank() && actions.busy == null) {
        actions.form(session, signup, "create") {
            val created = session.post(root, clientMarketingBody(
                "name" to name.trim(), "listId" to list.ifEmpty { null }, "language" to language,
            ))
            require(created.id.isNotBlank())
            session.open("$home/${segment(created.id)}")
        }
    }
}

private data class FormOptions(
    val lists: List<JSONObject>,
    val senders: List<JSONObject>,
    val properties: List<JSONObject>,
    val challenge: Boolean,
)

@Composable
private fun FormEditor(session: PageSession, path: String, form: JSONObject, signup: Boolean, actions: PageActions) {
    val options = readPage(path, actions.version) {
        val settings = session.get("$signupApi/settings")
        require(settings.has("challenge"))
        FormOptions(
            session.get("$clientMarketingApi/contact-lists").rows("lists"),
            session.get("$signupApi/senders").rows("senders"),
            session.get("$signupApi/forms/properties").rows("properties"),
            !settings.isNull("challenge"),
        )
    }
    if (options.failed) NessieErrorState(formsCopy(session, "loadFailedOne"), onRetry = actions::refresh)
    val support = options.value ?: return
    val patch = { body: JSONObject ->
        actions.form(session, signup, "save") {
            session.exchange(path, "PATCH", body)
            actions.refresh()
        }
    }
    val fields = listOf(
        Triple("name", "rename.label", 120), Triple("title", "setup.words.heading", 120),
        Triple("description", "setup.words.description", 500), Triple("buttonLabel", "setup.words.button", 40),
        Triple("successMessage", "setup.words.success", 300),
    )
    for ((field, label, limit) in fields) {
        key(field) {
            val initial = form.text(field)
            var draft by remember(path, initial) { mutableStateOf(initial) }
            ClientMarketingField(formsCopy(session, label), draft, { draft = it.take(limit) }, limit == 500)
            val valid = field !in listOf("name", "title", "buttonLabel") || draft.isNotBlank()
            if (draft != initial) PageButton(formsCopy(session, "save"), valid && actions.busy == null) {
                patch(clientMarketingBody(field to if (field == "redirectUrl") draft.trim().ifEmpty { null }
                    else draft.trim()))
            }
        }
    }
    FormLanding(session, path, form, actions, patch)
    ClientMarketingChoice(formsCopy(session, "setup.list.title"), form.text("listId"),
        support.lists.filter { signup || it.optBoolean("consentRequired") }.clientMarketingOptions()) {
        patch(clientMarketingBody("listId" to it))
    }
    val senderKey = if (signup) "sender" else "notify"
    ClientMarketingChoice(
        if (signup) session.copy.text("ClientsNewsletter", "forms.setup.sender.title")
        else formsCopy(session, "setup.notify.title"),
        form.obj(senderKey).text("connectionId"),
        listOf("" to if (signup) newsletterCopy(session, "forms.setup.sender.choose")
            else formsCopy(session, "setup.notify.choose")) + support.senders.map {
            it.text("connectionId") to clientsSenderLabel(it)
        },
    ) { patch(clientMarketingBody("${senderKey}ConnectionId" to it.ifEmpty { null })) }
    if (support.senders.isEmpty()) {
        if (!signup) PageNote(formsCopy(session, "setup.notify.none"))
        NewsletterSenderLink(session, signup)
    }
    ClientMarketingChoice(formsCopy(session, "setup.language.title"), form.text("language"), formsLanguages) {
        patch(clientMarketingBody("language" to it))
    }
    ClientMarketingChoice(formsCopy(session, "look.style"), form.text("style"),
        listOf("classic", "horizontal", "unstyled").map { it to formsCopy(session, "look.styles.$it.label") }) {
        patch(clientMarketingBody("style" to it))
    }
    PageNote(formsCopy(session, "look.styles.${form.text("style")}.help"))
    NessieSwitchRow(formsCopy(session, "setup.channel.title"), form.optBoolean("channel"), {
        patch(clientMarketingBody("channel" to it))
    })
    NessieSwitchRow(formsCopy(session, "location.record"), form.optBoolean("recordLocation"), {
        patch(clientMarketingBody("recordLocation" to it))
    })
    PageNote(formsCopy(session, "location.recordHelp"))
    NessieSwitchRow(formsCopy(session, "location.ipAddress"), form.optBoolean("recordIpAddress"), {
        patch(clientMarketingBody("recordIpAddress" to it))
    })
    PageNote(formsCopy(session, "location.ipAddressHelp") + " " + formsCopy(session, "location.help"))
    if (support.challenge || form.optBoolean("challenge")) {
        NessieSwitchRow(formsCopy(session, "protection.challenge"), form.optBoolean("challenge"), {
            patch(clientMarketingBody("challenge" to it))
        })
    } else PageButton(formsCopy(session, "protection.noProvider")) { session.open("/comms/newsletter?tab=settings") }
    FormFields(session, form, signup, support.properties, actions, patch)
    var preview by remember(path) { mutableStateOf(false) }
    PageButton(formsCopy(session, "preview.title")) { preview = !preview }
    if (preview) FormWidthPreview(session, form, signup)
}

/** Where a person lands after a plain form post: Nessie's page, or one on the team's own site. */
@Composable
private fun FormLanding(
    session: PageSession, path: String, form: JSONObject, actions: PageActions, patch: (JSONObject) -> Unit,
) {
    val saved = form.text("redirectUrl")
    var own by remember(path, saved) { mutableStateOf(saved.isNotEmpty()) }
    var address by remember(path, saved) { mutableStateOf(saved) }
    ClientMarketingChoice(formsCopy(session, "setup.after.where"), if (own) "redirect" else "page",
        listOf("page", "redirect").map { it to formsCopy(session, "setup.after.$it") }) {
        own = it == "redirect"
        if (!own && saved.isNotEmpty()) patch(clientMarketingBody("redirectUrl" to null))
    }
    if (!own) return
    ClientMarketingField(formsCopy(session, "setup.after.redirect"), address, { address = it.take(2000) })
    if (address.trim() != saved) PageButton(formsCopy(session, "save"), address.isNotBlank() && actions.busy == null) {
        patch(clientMarketingBody("redirectUrl" to address.trim()))
    }
}
