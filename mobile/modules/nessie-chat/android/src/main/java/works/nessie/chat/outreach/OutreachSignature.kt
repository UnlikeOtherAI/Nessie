package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*

private const val signatureApi = "$clientMarketingApi/email-signature"

private val signatureToken = Regex("""\\?\{((?:\\?[A-Z0-9_]){1,64})\\?\}""")
internal fun resolveSignature(source: String, values: Map<String, String>) = source.lineSequence()
    .mapNotNull { line ->
        var visible = !signatureToken.containsMatchIn(line)
        val rendered = signatureToken.replace(line) { match ->
            values[match.groupValues[1].replace("\\", "")].orEmpty().also { if (it.isNotBlank()) visible = true }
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

private suspend fun PageSession.signature(account: String, address: String): Signature = coroutineScope {
    val info = async { get(signatureApi) }
    val library = async { get("$signatureApi/catalog") }
    val signature = Signature(info.await(), library.await(), "/api/v1/identity/accounts/${segment(account)}/signature")
    if (signature.configured && account.isNotEmpty()) {
        val options = async { get(signature.account) }
        val fields = async { get("$signatureApi/values/${segment(route.user)}").obj("values") }
        val me = get("/api/auth/me")
        val values = fields.await()
        signature.values = values.keys().asSequence().associateWith(values::text) + mapOf(
            "EMAIL" to address,
            "FULL_NAME" to if (me.obj("auth").text("providerType") == "uoa") "" else me.obj("user").text("displayName"),
        )
        signature.settings = options.await()
    }
    signature
}

@Composable
internal fun OutreachSignature(session: PageSession, endpoint: JSONObject) {
    val id = endpoint.text("mailboxConnectionId")
    if (id.isNotEmpty()) ComposerSignature(session, "mailbox:$id", endpoint.text("address"), rememberActions())
}

@Composable
internal fun MailSignature(
    session: PageSession, account: AndroidMailAccount, grant: JSONObject, actions: PageActions,
    included: Boolean?, enabled: Boolean, change: (Boolean) -> Unit,
) {
    val target = if (account.source == "mailbox") "mailbox:" else "comms:"
    ComposerSignature(session, target + account.id, grant.text("address"), actions, included, enabled, change)
}

@Composable
private fun ComposerSignature(
    session: PageSession, account: String, address: String, actions: PageActions,
    included: Boolean? = null, enabled: Boolean = true, change: ((Boolean) -> Unit)? = null,
) {
    var revision by remember(account) { mutableIntStateOf(0) }
    val read = readPageWithPolicy(Triple(account, address, LocalGrantRevision.current), revision, true) {
        session.signature(account, address)
    }
    if (read.failed || change == null && actions.error != null) {
        NessieErrorState(actions.error.takeIf { change == null } ?: session.mail("sig.panel.loadError"),
            layout = NessieStateLayout.Inline, onRetry = { actions.clearError(); revision++ })
    }
    val signature = read.value ?: return
    val catalog = signature.catalog
    val templates = catalog.rows("templates")
    val editable = enabled && !read.loading && actions.busy == null
    if (editable && catalog.optBoolean("canChoose") && templates.isNotEmpty()) {
        ClientMarketingChoice(session.mail("sig.library.myChoice"), catalog.text("signatureId"),
            listOf("" to session.mail("sig.library.default")) + templates.clientMarketingOptions()) { selected ->
            actions.submit("signature", session.mail("sig.library.choiceError")) {
                session.exchange("$signatureApi/choice", "PUT", clientMarketingBody("signatureId" to selected.ifEmpty { null }))
                revision++
            }
        }
    }
    val active = signature.settings.optBoolean("enabled")
    when {
        signature.configured && (active || included == true) -> {
            if (change != null && editable) NessieSwitchRow(session.mail("signature"), included ?: active, change)
            if (included ?: active) SignaturePreview(session, signature)
        }
        signature.configured && signature.settings.optBoolean("canManage") -> {
            if (change == null) PageNote(outreachCopy(session, "s.compose.addressOff"))
            PageButton(session.mail("sig.compose.turnOn"), editable) {
                actions.submit("enable", session.mail("sig.mailbox.saveError")) {
                    session.exchange(signature.account, "PUT", clientMarketingBody("enabled" to true))
                    change?.invoke(true)
                    revision++
                }
            }
        }
        !signature.configured && (catalog.optBoolean("canManageTeam") || signature.overview.optBoolean("canManage")) ->
            PageButton(session.mail("sig.compose.addCompany"), editable) { session.open("/admin/email-addresses?tab=signature") }
    }
}

@Composable
private fun SignaturePreview(session: PageSession, signature: Signature) {
    val literal = signature.values.mapValues { (_, value) ->
        value.map { if (it in "\\[]()*_`") "\\$it" else it.toString() }.joinToString("")
    }
    if (signature.design.optBoolean("divider")) NessieDivider()
    SignatureGraphic(session, signature, "logo")
    val text = resolveSignature(signature.template.text("bodyMarkdown"), literal)
    if (text.isNotBlank()) NessiePageMargin { TranscriptText(session, text) }
    SignatureGraphic(session, signature, "banner")
    val small = resolveSignature(signature.design.text("smallPrint"), signature.values)
    if (small.isNotBlank()) NessiePageMargin { NessieText(small, role = NessieTextRole.Caption) }
}

@Composable
private fun SignatureGraphic(session: PageSession, signature: Signature, part: String) {
    val graphic = signature.design.obj(part)
    val attachment = graphic.text("attachmentId")
    if (!mailIdentifier(attachment)) return
    val image = (signature.catalog.rows("images") + signature.overview.rows("images"))
        .firstOrNull { it.text("attachmentId") == attachment }?.text("imageId").orEmpty()
    val path = if (mailIdentifier(image)) "/api/email-signature/images/$image" else "/api/attachments/$attachment"
    val cache = LocalContext.current.cacheDir
    var retry by remember(path) { mutableIntStateOf(0) }
    val preview = readPageWithPolicy(path to LocalGrantRevision.current, retry, true) {
        session.signatureImage(path, cache).asImageBitmap()
    }
    NessieAttachmentPreview(graphic.text("alt").ifBlank { signature.template.clientMarketingLabel() },
        preview.value, session.copy("Loading…"), Modifier.fillMaxWidth().height(NessieSize.avatarXxl),
        error = session.copy("Could not read the selected file.").takeIf { preview.failed }, onRetry = { retry++ })
}
