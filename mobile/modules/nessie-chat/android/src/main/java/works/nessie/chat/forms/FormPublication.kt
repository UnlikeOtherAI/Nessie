package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import org.json.JSONArray
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun FormPublication(session: PageSession, form: JSONObject, signup: Boolean, actions: PageActions) {
    FormBlocked(session, form, signup)
    val apiOrigin = Uri.parse(session.route.origin)
    val id = segment(form.id)
    if (apiOrigin.scheme !in listOf("http", "https") || apiOrigin.host.isNullOrEmpty() ||
        apiOrigin.userInfo != null || id.isEmpty()) {
        NessieErrorState(formsCopy(session, "loadFailedOne"))
        return
    }
    val base = apiOrigin.buildUpon().path("").clearQuery().fragment(null).build().toString().trimEnd('/')
    val admin = Uri.parse(LocalClientMarketingOrigins.current?.admin ?: base)
    val validAdmin = admin.scheme in listOf("http", "https") && !admin.host.isNullOrEmpty() && admin.userInfo == null
    if (!validAdmin) {
        NessieErrorState(formsCopy(session, "loadFailedOne"))
        return
    }
    val adminBase = admin.buildUpon().path("").clearQuery().fragment(null).build().toString().trimEnd('/')
    val rendered = readPage(listOf(form.toString(), base, adminBase, signup), actions.version) {
        val challenge = if (!form.optBoolean("challenge")) JSONObject.NULL else {
            val settings = session.get("$clientMarketingApi/newsletter/settings")
            require(settings.has("challenge"))
            val configured = settings.obj("challenge")
            if (!settings.isNull("challenge")) require(configured.text("siteKey").isNotBlank() &&
                configured.text("provider") in listOf("turnstile", "hcaptcha"))
            if (settings.isNull("challenge")) JSONObject.NULL else
                JSONObject(configured, arrayOf("provider", "siteKey"))
        }
        val fields = form.rows("fields").map { field ->
            JSONObject(field.toString()).apply { remove("propertyKey") }
        }
        val publicForm = JSONObject(form, arrayOf("id", "title", "description", "buttonLabel",
            "successMessage", "language", "style"))
            .put("brandName", form.text("title")).put("accepting", form.isNull("blocked"))
            .put("challenge", challenge).put("fields", JSONArray(fields))
        session.render(if (signup) "signup" else "contact", publicForm,
            JSONObject().put("api", base).put("admin", adminBase)) as JSONObject
    }
    if (rendered.failed) NessieErrorState(formsCopy(session, "loadFailedOne"), onRetry = actions::refresh)
    if (rendered.loading && rendered.value == null) NessieSpinner(label = session.copy("Loading…"))
    val result = rendered.value ?: return
    val hosted = result.text("pageURL")
    val uriHandler = LocalUriHandler.current
    val context = LocalContext.current
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    var copied by remember(hosted) { mutableStateOf("") }
    fun copy(key: String, value: String) {
        clipboard.setPrimaryClip(ClipData.newPlainText(formsCopy(session, key), value))
        copied = key
    }
    if (hosted.isNotEmpty()) {
        PageButton(formsCopy(session, "openPage")) {
            actions.submit("open-form", formsCopy(session, "loadFailedOne")) { uriHandler.openUri(hosted) }
        }
        PageNote(hosted)
        PageButton(formsCopy(session, if (copied == "copy") "embed.copied" else "copy")) { copy("copy", hosted) }
        if (signup) PageButton(session.copy("Share")) { if (session.active()) context.sharePageText(hosted) }
    }
    val embed = result.text("embedCode")
    fun words(key: String) = if (signup) newsletterCopy(session, "forms.$key") else formsCopy(session, key)
    if (signup && hosted.isNotEmpty()) PageNote(words("embed.link.help"))
    NessieSection(title = formsCopy(session, "embed.code.title")) {
        PageNote(words("embed.code.help"))
        PageNote(words(if (form.text("style") == "unstyled") "embed.code.unstyled" else "embed.code.styled"))
        PageNote(embed)
        PageButton(formsCopy(session, if (copied == "embed.code.copy") "embed.copied" else "embed.code.copy")) {
            copy("embed.code.copy", embed)
        }
    }
    NessieSection(title = formsCopy(session, "embed.assistant.title")) {
        val brief = result.text("assistantBrief")
        var showing by remember(hosted) { mutableStateOf(false) }
        PageButton(formsCopy(session, "embed.assistant.show")) { showing = !showing }
        if (showing) PageNote(brief)
        PageButton(formsCopy(session, if (copied == "embed.assistant.copy") "embed.copied" else "embed.assistant.copy")) {
            copy("embed.assistant.copy", brief)
        }
    }
    if (signup) NessieSection(title = words("embed.flow.title")) {
        val mailbox = form.optJSONObject("sender")?.text("address").orEmpty()
        PageNote(words("embed.flow.help"))
        PageNote(words("embed.flow.step1"))
        PageNote(newsletterCopy(session, "forms.embed.flow.step2",
            "sender" to mailbox.ifEmpty { words("embed.flow.noSender") }))
        PageNote(newsletterCopy(session, "forms.embed.flow.step3", "list" to words("embed.flow.theList")))
    } else NessieSection(title = formsCopy(session, "embed.flow.title")) {
        PageNote(formsCopy(session, "embed.flow.help"))
        PageNote(formsCopy(session, "embed.flow.step1"))
        val mailbox = form.optJSONObject("notify")?.text("address").orEmpty()
        PageNote(if (mailbox.isEmpty()) formsCopy(session, "embed.flow.step2None")
        else session.copy.text("ClientsForms", "embed.flow.step2", "mailbox" to mailbox))
        PageNote(formsCopy(session, "embed.flow.step3"))
    }
}
