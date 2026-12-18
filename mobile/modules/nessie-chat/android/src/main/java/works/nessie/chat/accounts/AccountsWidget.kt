package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ClientsAccountWidget(session: PageSession, endpoint: JSONObject, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val path = "$clientMarketingApi/website-chat/${segment(endpoint.id)}"
    val read = readPage(path, actions.version) { session.get(path) }
    if (read.failed) NessieErrorState(label("accounts.error"), onRetry = actions::refresh)
    val widget = read.value ?: return
    val appearance = widget.obj("appearance")
    val intake = widget.obj("intake")
    val limits = widget.obj("limits")
    var preview by remember(path) { mutableStateOf(false) }
    var confirmation by remember(path) { mutableStateOf("") }
    fun patch(field: String, value: Any?) {
        actions.submit(field, label("accounts.error")) {
            try {
                session.exchange(path, "PATCH", clientMarketingBody(field to value, "revision" to widget.getInt("revision")))
            } finally {
                actions.refresh()
            }
        }
    }
    fun appearance(field: String, value: Any) = patch("appearance", clientMarketingBody(field to value))
    fun intake(field: String, value: Any) = patch("intake", clientMarketingBody(field to value))
    fun limits(field: String, value: Any) = patch("limits", clientMarketingBody(field to value))
    fun consent(field: String, value: Any?) = intake("consent", JSONObject(intake.obj("consent").toString())
        .put(field, value ?: JSONObject.NULL))
    NessieSection(title = label("web.look.title")) {
        ClientsAccountSavedField(session, "web.page.rename", widget.clientMarketingLabel(), actions) { patch("label", it) }
        for ((field, labelKey) in listOf("label" to "label", "title" to "panelTitle",
            "welcome" to "welcome", "accent" to "colour")) {
            key(field) {
                ClientsAccountSavedField(session, "web.look.$labelKey", appearance.text(field), actions,
                    multiline = field == "welcome") { appearance(field, it) }
            }
        }
        val choices = listOf(
            Triple("position", "corner", listOf("bottom-left", "bottom-right")),
            Triple("shape", "shape", listOf("circle", "rounded", "pill")),
            Triple("size", "size", listOf("small", "medium", "large")),
            Triple("theme", "theme", listOf("auto", "light", "dark")),
        )
        for ((field, key, values) in choices) ClientMarketingChoice(label("web.look.$key"), appearance.text(field),
            values.map { it to label("web.look.${key}s.$it") }) { appearance(field, it) }
        ClientMarketingChoice(label("web.look.language"), appearance.text("language"),
            listOf("auto" to label("web.look.languageAuto")) + listOf("en-GB", "en-US", "cs", "de", "es", "fr", "it").map {
                it to label("web.look.languages.$it")
            }) { appearance("language", it) }
        val icon = appearance.obj("icon")
        ClientMarketingChoice(label("web.look.mark"), icon.text("name"),
            listOf("chat", "help", "message", "sparkle", "headset", "wave").map {
                it to label("web.look.marks.$it")
            }) { appearance("icon", clientMarketingBody("kind" to "mark", "name" to it)) }
        ClientsAccountSavedField(session, "web.look.emoji", icon.text("emoji"), actions) {
            appearance("icon", if (it.isBlank()) clientMarketingBody("kind" to "mark", "name" to "chat")
                else clientMarketingBody("kind" to "emoji", "emoji" to it))
        }
        ClientsAccountSavedField(session, "web.look.offset", appearance.optInt("offset").toString(), actions) {
            it.toIntOrNull()?.takeIf { offset -> offset in 8..64 }?.let { offset -> appearance("offset", offset) }
        }
        NessieSwitchRow(label("web.look.poweredBy"), appearance.optBoolean("poweredBy"), { appearance("poweredBy", it) })
        val devices = appearance.accountStrings("devices")
        for (device in listOf("mobile", "tablet", "desktop")) {
            NessieSwitchRow(label("web.look.device.$device"), device in devices, {
                appearance("devices", JSONArray(if (it) devices + device else devices - device))
            })
        }
        PageButton(label("web.preview.title")) { preview = !preview }
        if (preview) {
            NessiePageHeader(appearance.text("title"), subtitle = appearance.text("welcome"))
            PageNote(appearance.text("label"))
            for (field in listOf("name", "email")) if (intake.text(field) != "off") {
                PageNote(label("web.intake.$field"))
            }
            if (intake.obj("consent").optBoolean("required")) PageNote(intake.obj("consent").text("text"))
        }
    }
    ClientsAccountWidgetLanguages(session, appearance.obj("localization"), actions) { appearance("localization", it) }
    NessieSection(title = label("web.intake.title")) {
        for (field in listOf("name", "email")) {
            ClientMarketingChoice(label("web.intake.$field"), intake.text(field),
                listOf("off", "optional", "required").map { it to label("web.intake.asks.$it") }) { intake(field, it) }
        }
        val consent = intake.obj("consent")
        NessieSwitchRow(label("web.intake.consent"), consent.optBoolean("required"), { consent("required", it) })
        if (consent.optBoolean("required")) {
            ClientsAccountSavedField(session, "web.intake.consentText", consent.text("text"), actions, true) {
                consent("text", it)
            }
            ClientsAccountSavedField(session, "web.intake.consentUrl", consent.text("url"), actions) {
                consent("url", it.ifEmpty { null })
            }
        }
    }
    if (endpoint.optBoolean("canManageAgents")) NessieSection(title = label("web.answers.title")) {
        val support = readPage(path to "answers", actions.version) {
            session.get("$path/folder-candidates").rows("spaces") to
                session.get("$clientsAccountsApi/${segment(endpoint.id)}/agents").rows("agents")
        }
        if (support.failed) NessieErrorState(label("accounts.error"), onRetry = actions::refresh)
        val (spaces, agents) = support.value ?: return@NessieSection
        if (agents.none { it.text("mode") in listOf("auto", "draft") }) {
            PageButton(label("web.answers.support.add"), actions.busy == null) {
                actions.submit("support", label("accounts.error")) {
                    session.post("$path/support", JSONObject())
                    actions.refresh()
                }
            }
        }
        val sources = widget.rows("answerSources")
        val enabled = sources.map { it.text("spaceId") }
        for (space in (sources + spaces).distinctBy { it.text("spaceId") }) {
            val id = space.text("spaceId")
            NessieSwitchRow(space.clientMarketingLabel(), id in enabled, {
                val next = if (it) enabled + id else enabled - id
                patch("answerSources", JSONArray(next.map { value -> clientMarketingBody("spaceId" to value) }))
            })
        }
    }
    NessieSection(title = label("web.limits.title")) {
        ClientsAccountSavedField(session, "web.limits.autoRepliesPerDay", limits.optInt("autoRepliesPerDay").toString(),
            actions) {
            it.toIntOrNull()?.takeIf { number -> number in 1..10_000 }?.let { number ->
                limits("autoRepliesPerDay", number)
            }
        }
        ClientsAccountSavedField(session, "web.limits.domains", limits.accountStrings("allowedDomains").joinToString("\n"),
            actions, true) {
            limits("allowedDomains", JSONArray(it.split(Regex("\\s+")).filter(String::isNotBlank)))
        }
        NessieSwitchRow(label("web.limits.pause"), limits.optBoolean("autoRepliesPaused"), {
            limits("autoRepliesPaused", it)
        })
        NessieSwitchRow(label("web.install.shown"), !limits.optBoolean("hiddenOnWebsites"), {
            limits("hiddenOnWebsites", !it)
        })
    }
    NessieSection(title = label("web.install.title")) {
        val key = widget.text("key")
        val script = widget.text("scriptUrl")
        if (key.isNotEmpty() && script.isNotEmpty()) {
            val snippet = "<script src=\"$script\" data-key=\"$key\" async></script>"
            val clipboard = LocalContext.current.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            PageNote(snippet)
            PageButton(session.copy("Copy")) { clipboard.setPrimaryClip(ClipData.newPlainText(label("web.install.title"), snippet)) }
        }
        PageButton(label("web.install.rotate"), actions.busy == null) { confirmation = "rotate" }
        PageButton(label("web.remove.action"), actions.busy == null) { confirmation = "remove" }
    }
    if (confirmation.isNotEmpty()) {
        val rotating = confirmation == "rotate"
        val args = "label" to widget.clientMarketingLabel()
        val title = clientsAccountsCopy(session, if (rotating) "web.install.rotateTitle" else "web.remove.title", args)
        val message = clientsAccountsCopy(session, if (rotating) "web.install.rotateBody" else "web.remove.body", args)
        NessieConfirm(isPresented = true, title = title, message = message,
            confirmTitle = label(if (rotating) "web.install.rotateConfirm" else "web.remove.confirm"),
            cancelTitle = label("common.cancel"), onDismiss = { confirmation = "" }, onConfirm = {
                actions.submit(confirmation, label("accounts.error")) {
                    if (rotating) { session.post("$path/key", JSONObject()); actions.refresh() }
                    else { session.exchange(path, "DELETE", clientMarketingBody("remove" to true)); session.open(clientsAccountsHome) }
                }
            })
    }
}
