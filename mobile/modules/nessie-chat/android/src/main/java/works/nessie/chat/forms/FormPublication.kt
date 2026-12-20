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
internal fun FormPublication(
    session: PageSession, form: JSONObject, signup: Boolean, actions: PageActions, previewOnly: Boolean = false,
) {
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
    if (previewOnly) {
        val document = result.text("preview")
        if (document.isBlank()) NessieErrorState(formsCopy(session, "loadFailedOne"))
        else NessieHTMLPreview(document)
        return
    }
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
    NessieSection(title = formsCopy(session, "embed.code.title")) {
        PageNote(formsCopy(session, "embed.code.help"))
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
}
