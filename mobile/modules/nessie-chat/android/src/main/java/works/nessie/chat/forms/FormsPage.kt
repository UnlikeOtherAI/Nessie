package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Locale

private const val formsHome = "/comms/contact-forms"
private const val signupHome = "/comms/newsletter/forms"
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
            if (creating) FormCreate(session, root, home, signup, actions)
            val rows = form.rows("forms")
            if (rows.isEmpty() && !creating) NessieEmptyState(formsCopy(session, "firstTime.title"))
            NessieSection {
                for (row in rows) ClientMarketingLink(row.clientMarketingLabel(), row.text("title")) {
                    session.open("$home/${segment(row.id)}")
                }
            }
        } else {
            val path = "$root/$identifier"
            val personTab = if (signup) "signups" else "messages"
            NessiePageHeader(form.clientMarketingLabel())
            val blocked = form.text("blocked")
            PageNote(if (blocked.isEmpty()) formsCopy(session, "status.open") else if (signup) {
                session.copy.text("ClientsNewsletter", "forms.blocked.$blocked")
            } else formsCopy(session, "blocked.noList"))
            NessiePageMargin {
                NessieSegmentedControl(formsCopy(session, "tabsLabel"), tab, {
                    session.open(clientMarketingQuery("$home/$identifier", "tab" to it))
                }, listOf("form", "embed", personTab).map {
                    NessieOption(it, if (signup) session.copy.text("ClientsNewsletter", "forms.tabs.$it")
                    else formsCopy(session, "tabs.$it"))
                })
            }
            when (tab) {
                personTab -> FormSubmissions(session, path, signup, actions)
                "embed" -> FormPublication(session, form, signup)
                else -> FormEditor(session, path, form, signup, actions)
            }
            var deleting by remember(path) { mutableStateOf(false) }
            PageButton(formsCopy(session, "actions.delete"), actions.busy == null) { deleting = true }
            NessieConfirm(
                isPresented = deleting,
                title = session.copy.text("ClientsForms", "delete.title", "name" to form.clientMarketingLabel()),
                message = formsCopy(session, "delete.body"),
                confirmTitle = formsCopy(session, "actions.delete"),
                cancelTitle = formsCopy(session, "actions.cancel"),
                onDismiss = { deleting = false },
                onConfirm = {
                    actions.submit("delete", failure) {
                        session.exchange(path, "DELETE", clientMarketingBody("delete" to true))
                        session.open(if (signup) "/comms/newsletter?tab=forms" else home)
                    }
                },
            )
        }
    }
}

internal fun formsCopy(session: PageSession, key: String) = session.copy.text("ClientsForms", key)

@Composable
private fun FormCreate(session: PageSession, root: String, home: String, signup: Boolean, actions: PageActions) {
    val lists = readPage(root, actions.version) { session.get("$clientMarketingApi/contact-lists").rows("lists") }
    var name by remember { mutableStateOf("") }
    var list by remember { mutableStateOf("") }
    var language by remember { mutableStateOf(session.copy.locale.toLanguageTag()) }
    if (lists.failed) NessieErrorState(formsCopy(session, "loadFailedOne"), onRetry = actions::refresh)
    ClientMarketingField(formsCopy(session, "new.name"), name, { name = it.take(120) })
    ClientMarketingChoice(formsCopy(session, "new.language"), language, formsLanguages) { language = it }
    ClientMarketingChoice(
        formsCopy(session, "new.list"), list, listOf("" to formsCopy(session, "new.ownListUnnamed")) +
            lists.value.orEmpty().filter { signup || it.optBoolean("consentRequired") }.clientMarketingOptions(),
    ) { list = it }
    PageButton(formsCopy(session, "new.create"), lists.value != null && name.isNotBlank() && actions.busy == null) {
        actions.submit("create", formsCopy(session, "loadFailedOne")) {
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
        actions.submit("save", formsCopy(session, "loadFailedOne")) {
            session.exchange(path, "PATCH", body)
            actions.refresh()
        }
    }
    val fields = listOf(
        Triple("name", "rename.label", 120), Triple("title", "setup.words.heading", 120),
        Triple("description", "setup.words.description", 500), Triple("buttonLabel", "setup.words.button", 40),
        Triple("successMessage", "setup.words.success", 300), Triple("redirectUrl", "setup.after.redirect", 2000),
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
    ClientMarketingChoice(formsCopy(session, "setup.list.title"), form.text("listId"),
        support.lists.filter { signup || it.optBoolean("consentRequired") }.clientMarketingOptions()) {
        patch(clientMarketingBody("listId" to it))
    }
    val senderKey = if (signup) "sender" else "notify"
    ClientMarketingChoice(
        if (signup) session.copy.text("ClientsNewsletter", "forms.setup.sender.title")
        else formsCopy(session, "setup.notify.title"),
        form.obj(senderKey).text("connectionId"),
        listOf("" to formsCopy(session, "setup.notify.choose")) + support.senders.map {
            it.text("connectionId") to it.text("address")
        },
    ) { patch(clientMarketingBody("${senderKey}ConnectionId" to it.ifEmpty { null })) }
    ClientMarketingChoice(formsCopy(session, "setup.language.title"), form.text("language"), formsLanguages) {
        patch(clientMarketingBody("language" to it))
    }
    ClientMarketingChoice(formsCopy(session, "look.style"), form.text("style"),
        listOf("classic", "horizontal", "unstyled").map { it to formsCopy(session, "look.styles.$it.label") }) {
        patch(clientMarketingBody("style" to it))
    }
    NessieSwitchRow(formsCopy(session, "setup.channel.title"), form.optBoolean("channel"), {
        patch(clientMarketingBody("channel" to it))
    })
    if (support.challenge || form.optBoolean("challenge")) {
        NessieSwitchRow(formsCopy(session, "protection.challenge"), form.optBoolean("challenge"), {
            patch(clientMarketingBody("challenge" to it))
        })
    } else PageButton(formsCopy(session, "protection.noProvider")) { session.open("/comms/newsletter?tab=settings") }
    FormFields(session, form, signup, support.properties, actions, patch)
    var preview by remember(path) { mutableStateOf(false) }
    PageButton(formsCopy(session, "preview.title")) { preview = !preview }
    if (preview) {
        NessiePageHeader(form.text("title"), subtitle = form.text("description"))
        for (field in form.rows("fields")) PageNote(field.text("label"))
        PageNote(form.text("buttonLabel"))
    }
}

@Composable
private fun FormFields(
    session: PageSession,
    form: JSONObject,
    signup: Boolean,
    properties: List<JSONObject>,
    actions: PageActions,
    patch: (JSONObject) -> Unit,
) {
    val originals = form.rows("fields")
    var fields by remember(form.id, form.optJSONArray("fields")?.toString()) { mutableStateOf(originals) }
    fun replace(index: Int, field: JSONObject) {
        fields = fields.toMutableList().apply { set(index, field) }
    }
    NessieSection(title = formsCopy(session, "setup.fields.title")) {
        for ((index, row) in fields.withIndex()) key(index, row.text("id"), row.text("key")) {
            val kind = row.text("kind")
            ClientMarketingField(formsCopy(session, "fields.label"), row.text("label"), {
                replace(index, JSONObject(row.toString()).put("label", it))
            })
            if (kind !in listOf("email", "consent")) {
                NessieSwitchRow(formsCopy(session, "fields.required"), row.optBoolean("required"), {
                    replace(index, JSONObject(row.toString()).put("required", it))
                })
                PageButton(formsCopy(session, "fields.remove")) { fields = fields.toMutableList().apply {
                    removeAt(index)
                } }
            }
        }
    }
    if (fields.size < 12) {
        val mapped = fields.map { it.text("propertyKey") }.toSet()
        val available = properties.filter {
            it.text("key").isNotBlank() && it.text("key") !in mapped && it.text("identity") != "email" &&
                (!signup || it.optBoolean("isName"))
        }
        ClientMarketingChoice(formsCopy(session, "fields.add"), "", available.map {
            it.text("key") to it.clientMarketingLabel()
        }) { next ->
            val target = available.firstOrNull { it.text("key") == next } ?: return@ClientMarketingChoice
            fields = fields + clientMarketingBody(
                "kind" to "text", "label" to target.clientMarketingLabel(), "propertyKey" to next, "required" to false,
            )
        }
    }
    if (fields != originals) PageButton(formsCopy(session, "save"), actions.busy == null) {
        patch(clientMarketingBody("fields" to JSONArray(fields)))
    }
}
