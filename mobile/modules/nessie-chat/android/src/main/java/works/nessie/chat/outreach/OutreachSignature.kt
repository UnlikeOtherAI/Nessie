package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*

private const val signatureApi = "$clientMarketingApi/email-signature"

private val signatureToken = Regex("""\{([A-Z][A-Z0-9_]{0,63})\}""")
internal fun resolveSignature(source: String, values: Map<String, String>) = source.lineSequence()
    .mapNotNull { line ->
        var visible = !signatureToken.containsMatchIn(line)
        val rendered = signatureToken.replace(line) { match ->
            values[match.groupValues[1]].orEmpty().also { if (it.isNotBlank()) visible = true }
        }
        rendered.takeIf { visible }
    }.joinToString("\n")

private class Signature(
    val overview: JSONObject, val catalog: JSONObject, val account: String,
) {
    val template = catalog.rows("templates").find { it.id == catalog.text("signatureId") } ?: overview.obj("template")
    val design = template.obj("design")
    val configured = template.text("bodyMarkdown").isNotBlank() || design.text("smallPrint").isNotBlank() ||
        !design.isNull("logo") || !design.isNull("banner")
    var settings = JSONObject()
    var values = emptyMap<String, String>()
}

private suspend fun PageSession.signature(endpoint: JSONObject): Signature = coroutineScope {
    val info = async { get(signatureApi) }
    val library = async { get("$signatureApi/catalog") }
    val id = segment(endpoint.text("mailboxConnectionId"))
    val signature = Signature(info.await(), library.await(), "/api/v1/identity/accounts/mailbox:$id/signature")
    if (signature.configured && id.isNotEmpty()) {
        val options = async { get(signature.account) }
        val fields = async { get("$signatureApi/values/${segment(route.user)}").obj("values") }
        val me = get("/api/auth/me")
        val values = fields.await()
        signature.values = values.keys().asSequence().associateWith(values::text) + mapOf(
            "EMAIL" to endpoint.text("address"),
            "FULL_NAME" to if (me.obj("auth").text("providerType") == "uoa") "" else me.obj("user").text("displayName"),
        )
        signature.settings = options.await()
    }
    signature
}

@Composable
internal fun OutreachSignature(session: PageSession, endpoint: JSONObject) {
    val actions = rememberActions()
    fun label(key: String) = outreachCopy(session, key)
    val read = readPage(endpoint.id, actions.version) { session.signature(endpoint) }
    if (read.failed || actions.error != null)
        NessieErrorState(label("b.problem.conflict"), layout = NessieStateLayout.Inline, onRetry = actions::refresh)
    val signature = read.value ?: return
    val catalog = signature.catalog
    val templates = catalog.rows("templates")
    if (catalog.optBoolean("canChoose") && templates.isNotEmpty()) {
        ClientMarketingChoice(label("s.library.myChoice"), catalog.text("signatureId"),
            listOf("" to label("s.library.default")) + templates.clientMarketingOptions()) { selected ->
            actions.submit("signature", label("b.problem.conflict")) {
                session.exchange("$signatureApi/choice", "PUT", clientMarketingBody("signatureId" to selected.ifEmpty { null }))
                actions.refresh()
            }
        }
    }
    when {
        signature.configured && signature.settings.optBoolean("enabled") -> {
            for (part in listOf("logo", "body", "banner", "smallPrint")) key(part) {
                if (part == "body" || part == "smallPrint") {
                    val body = if (part == "body") signature.template.text("bodyMarkdown") else signature.design.text(part)
                    val text = resolveSignature(body, signature.values)
                    if (text.isNotBlank()) PageNote(text)
                } else {
                    val image = segment(signature.design.obj(part).text("attachmentId"))
                    if (image.isNotBlank()) {
                        val data = readPage(image, 0) { session.avatar("/api/attachments/$image") }
                        menuPicture(data.value.orEmpty())?.let {
                            NessieAvatar(signature.template.clientMarketingLabel(), image = it,
                                shape = NessieAvatarShape.Tile, size = NessieAvatarSize.Xxl)
                        }
                    }
                }
            }
        }
        signature.configured && signature.settings.optBoolean("canManage") -> {
            PageNote(label("s.compose.addressOff"))
            PageButton(label("s.compose.turnOn"), actions.busy == null) {
                actions.submit("enable", label("b.problem.conflict")) {
                    session.exchange(signature.account, "PUT", clientMarketingBody("enabled" to true))
                    actions.refresh()
                }
            }
        }
        !signature.configured && (catalog.optBoolean("canManageTeam") || signature.overview.optBoolean("canManage")) ->
            PageButton(label("s.compose.addCompany")) { session.open("/admin/email-addresses?tab=signature") }
    }
}
