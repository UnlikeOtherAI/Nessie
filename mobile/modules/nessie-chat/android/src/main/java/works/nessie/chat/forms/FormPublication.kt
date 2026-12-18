package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.text.TextUtils
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun FormPublication(session: PageSession, form: JSONObject, signup: Boolean, actions: PageActions) {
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
    val pagePath = if (signup) "/newsletter/subscribe/$id" else "/contact/$id"
    val hosted = if (validAdmin) admin.buildUpon().path(pagePath).clearQuery().fragment(null).build().toString() else ""
    val publicPost = if (signup) "$base/api/newsletter/subscribe/post" else "$base/api/contact/post"
    val formUrl = clientMarketingQuery(publicPost, "f" to form.id)
    val challenge = readPage(form.id to form.optBoolean("challenge"), actions.version) {
        if (!form.optBoolean("challenge")) JSONObject() else {
            val settings = session.get("$clientMarketingApi/newsletter/settings")
            require(settings.has("challenge"))
            val configured = settings.obj("challenge")
            if (!settings.isNull("challenge")) require(configured.text("siteKey").isNotBlank() &&
                configured.text("provider") in listOf("turnstile", "hcaptcha"))
            configured
        }
    }
    val uriHandler = LocalUriHandler.current
    val clipboard = LocalContext.current.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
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
    }
    if (challenge.failed) NessieErrorState(formsCopy(session, "loadFailedOne"), onRetry = actions::refresh)
    val provider = challenge.value ?: return
    val embed = formEmbedHtml(form, formUrl, provider)
    NessieSection(title = formsCopy(session, "embed.code.title")) {
        PageNote(formsCopy(session, "embed.code.help"))
        PageNote(embed)
        PageButton(formsCopy(session, if (copied == "embed.code.copy") "embed.copied" else "embed.code.copy")) {
            copy("embed.code.copy", embed)
        }
    }
    NessieSection(title = formsCopy(session, "embed.assistant.title")) {
        val brief = listOf(form.text("title"), formsCopy(session, "embed.code.help"), embed, hosted).joinToString("\n\n")
        var showing by remember(hosted) { mutableStateOf(false) }
        PageButton(formsCopy(session, "embed.assistant.show")) { showing = !showing }
        if (showing) PageNote(brief)
        PageButton(formsCopy(session, if (copied == "embed.assistant.copy") "embed.copied" else "embed.assistant.copy")) {
            copy("embed.assistant.copy", brief)
        }
    }
}

private fun formEmbedHtml(form: JSONObject, target: String, challenge: JSONObject): String = buildString {
    fun escape(value: String) = TextUtils.htmlEncode(value)
    val style = escape(form.text("style"))
    appendLine("<form method=\"post\" action=\"${escape(target)}\" class=\"nessie-signup nessie-signup--$style\">")
    appendLine("<h2>${escape(form.text("title"))}</h2>")
    if (form.text("description").isNotBlank()) appendLine("<p>${escape(form.text("description"))}</p>")
    for (field in form.rows("fields")) {
        val kind = field.text("kind")
        val name = escape(field.text("tag"))
        val label = escape(field.text("label"))
        val required = if (field.optBoolean("required")) " required" else ""
        val options = field.rows("options")
        val given = when (kind) {
            "select", "choice" -> "<select name=\"$name\"$required><option value=\"\"></option>" +
                options.joinToString("") { "<option value=\"${escape(it.text("value"))}\">${escape(it.text("label"))}</option>" } +
                "</select>"
            "textarea" -> "<textarea name=\"$name\"$required></textarea>"
            "checkbox", "consent" -> "<input type=\"checkbox\" name=\"$name\" value=\"yes\"$required>"
            "radio", "checkboxes" -> {
                val type = if (kind == "radio") "radio" else "checkbox"
                val mustSelect = if (kind == "radio") required else ""
                options.joinToString("") {
                    "<label><input type=\"$type\" name=\"$name\" value=\"${escape(it.text("value"))}\"$mustSelect>" +
                        "${escape(it.text("label"))}</label>"
                }
            }
            else -> {
                val type = if (kind == "email") "email" else if (kind == "phone") "tel" else "text"
                "<input type=\"$type\" name=\"$name\"$required>"
            }
        }
        if (kind in listOf("radio", "checkboxes")) appendLine("<fieldset><legend>$label</legend>$given</fieldset>")
        else appendLine("<label>$label $given</label>")
        if (field.text("help").isNotBlank()) appendLine("<small>${escape(field.text("help"))}</small>")
    }
    val honeypot = escape(form.id.replace("-", ""))
    appendLine("<div hidden><input name=\"b_$honeypot\" value=\"\" tabindex=\"-1\" autocomplete=\"off\"></div>")
    val widget = when (challenge.text("provider")) {
        "turnstile" -> "cf-turnstile" to "https://challenges.cloudflare.com/turnstile/v0/api.js"
        "hcaptcha" -> "h-captcha" to "https://js.hcaptcha.com/1/api.js"
        else -> null
    }
    widget?.let { (className, script) ->
        appendLine("<div class=\"$className\" data-sitekey=\"${escape(challenge.text("siteKey"))}\"></div>")
        appendLine("<script src=\"$script\" async defer></script>")
    }
    appendLine("<button type=\"submit\">${escape(form.text("buttonLabel"))}</button>")
    append("</form>")
}
