package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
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

internal class Signature(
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

/** The signature an email leaves with: what it says for the person sending, whether it is on for the
 * address, and which of the team's signatures it is. */
internal class ComposerSignature(
    private val session: PageSession, private val actions: PageActions, private val read: Read<Signature>,
    val reload: () -> Unit,
) {
    val value = read.value
    val failed get() = read.failed
    val error get() = actions.error
    val idle get() = !read.loading && actions.busy == null
    private val catalog = value?.catalog ?: JSONObject()
    /** A person may pick one of the team's signatures as their own. */
    val choices = if (catalog.optBoolean("canChoose")) catalog.rows("templates") else emptyList()
    val chosen = catalog.text("signatureId")
    val active = value != null && value.configured && value.settings.optBoolean("enabled")
    val canToggle = value != null && value.configured && value.settings.optBoolean("canManage")
    val canTurnOn = value != null && value.configured && !active && value.settings.optBoolean("canManage")
    val canAdd = value != null && !value.configured &&
        (catalog.optBoolean("canManageTeam") || value.overview.optBoolean("canManage"))

    fun choose(id: String) = actions.submit("signature", session.mail("sig.library.choiceError")) {
        session.exchange("$signatureApi/choice", "PUT", clientMarketingBody("signatureId" to id.ifEmpty { null }))
        reload()
    }

    fun setEnabled(enabled: Boolean, done: () -> Unit = {}) =
        actions.submit("enable", session.mail("sig.mailbox.saveError")) {
            session.exchange(requireNotNull(value).account, "PUT", clientMarketingBody("enabled" to enabled))
            done()
            reload()
        }

    fun turnOn(done: () -> Unit = {}) = setEnabled(true, done)

    fun add() = session.open("/admin/email-addresses?tab=signature")
}

/** `account` is `mailbox:…` or `comms:…`, as the server names the account of an address. */
@Composable
internal fun rememberComposerSignature(
    session: PageSession, account: String, address: String, actions: PageActions,
): ComposerSignature {
    var revision by remember(account) { mutableIntStateOf(0) }
    val read = readPageWithPolicy(Triple(account, address, LocalGrantRevision.current), revision, true) {
        session.signature(account, address)
    }
    return ComposerSignature(session, actions, read) { actions.clearError(); revision++ }
}

@Composable
internal fun OutreachSignature(session: PageSession, endpoint: JSONObject) {
    val id = endpoint.text("mailboxConnectionId")
    if (id.isNotEmpty()) SignatureFields(session,
        rememberComposerSignature(session, "mailbox:$id", endpoint.text("address"), rememberActions()))
}

@Composable
internal fun MailSignature(
    session: PageSession, account: AndroidMailAccount, grant: JSONObject, actions: PageActions,
    included: Boolean?, enabled: Boolean, change: (Boolean) -> Unit,
) {
    val target = if (account.source == "mailbox") "mailbox:" else "comms:"
    SignatureFields(session, rememberComposerSignature(session, target + account.id, grant.text("address"), actions),
        included, enabled, change)
}

/** The signature in a form, with the choices that go with it. */
@Composable
private fun SignatureFields(
    session: PageSession, signature: ComposerSignature,
    included: Boolean? = null, enabled: Boolean = true, change: ((Boolean) -> Unit)? = null,
) {
    // A form that sends has its own place for what its actions refuse.
    val error = signature.error.takeIf { change == null }
    if (signature.failed || error != null) {
        NessieErrorState(error ?: session.mail("sig.panel.loadError"),
            layout = NessieStateLayout.Inline, onRetry = signature.reload)
    }
    val value = signature.value ?: return
    val editable = enabled && signature.idle
    if (editable && signature.choices.isNotEmpty()) {
        ClientMarketingChoice(session.mail("sig.library.myChoice"), signature.chosen,
            listOf("" to session.mail("sig.library.default")) + signature.choices.clientMarketingOptions(),
            signature::choose)
    }
    when {
        signature.active || value.configured && included == true -> {
            if (change != null && editable) NessieSwitchRow(session.mail("signature"), included ?: true, change)
            if (included ?: true) NessiePageMargin { SignaturePreview(session, value) }
        }
        signature.canTurnOn -> {
            if (change == null) PageNote(outreachCopy(session, "s.compose.addressOff"))
            PageButton(session.mail("sig.compose.turnOn"), editable) { signature.turnOn { change?.invoke(true) } }
        }
        signature.canAdd -> PageButton(session.mail("sig.compose.addCompany"), editable, onClick = signature::add)
    }
}

/** Inline signature controls and preview shown under an Outbox email. */
@Composable
internal fun OutboxSignatureSection(session: PageSession, signature: ComposerSignature, editable: Boolean) {
    val hasControls = editable && (signature.canToggle || signature.choices.isNotEmpty() || signature.canAdd)
    val hasPreview = signature.active && signature.value != null
    val hasError = signature.failed || signature.error != null
    if (!hasControls && !hasPreview && !hasError) return
    Column(Modifier.padding(top = NessieSpace.s16), verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
        if (hasError) {
            NessiePageMargin {
                NessieErrorState(
                    signature.error ?: session.mail("sig.panel.loadError"),
                    layout = NessieStateLayout.Inline,
                    onRetry = signature.reload,
                )
            }
        }
        if (editable && signature.canToggle) {
            NessieSwitchRow(
                title = outreachCopy(session, "s.compose.toggle"),
                value = signature.active,
                onChange = { next -> if (signature.idle) signature.setEnabled(next) },
                detail = outreachCopy(session, if (signature.active) "s.compose.included" else "s.compose.excluded"),
                isBusy = !signature.idle,
            )
        }
        if (editable && signature.choices.isNotEmpty() && (signature.active || !signature.canToggle)) {
            val options = listOf(NessieOption("", outreachCopy(session, "s.library.default"))) +
                signature.choices.map { NessieOption(it.id, it.clientMarketingLabel()) }
            val choiceLabel = outreachCopy(session, "s.library.myChoice")
            NessiePageMargin {
                NessieFormField(choiceLabel) {
                    NessieSelect(
                        placeholder = choiceLabel,
                        value = signature.chosen,
                        onChange = { next -> if (signature.idle) signature.choose(next) },
                        options = options,
                        enabled = signature.idle,
                    )
                }
            }
        }
        if (editable && signature.canAdd) {
            NessiePageMargin {
                NessieLink(outreachCopy(session, "s.compose.addCompany"), signature::add)
            }
        }
        if (hasPreview) {
            signature.value?.let { current ->
                NessiePageMargin {
                    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
                        SignaturePreview(session, current)
                    }
                }
            }
        }
    }
}

/** The signature itself, in the type of the email above it. */
@Composable
internal fun SignaturePreview(session: PageSession, signature: Signature) {
    val literal = signature.values.mapValues { (_, value) ->
        value.map { if (it in "\\[]()*_`") "\\$it" else it.toString() }.joinToString("")
    }
    if (signature.design.optBoolean("divider")) NessieDivider()
    SignatureGraphic(session, signature, "logo")
    val text = resolveSignature(signature.template.text("bodyMarkdown"), literal)
    if (text.isNotBlank()) TranscriptText(session, text)
    SignatureGraphic(session, signature, "banner")
    val small = resolveSignature(signature.design.text("smallPrint"), signature.values)
    if (small.isNotBlank()) NessieText(small, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
}

@Composable
private fun SignatureGraphic(session: PageSession, signature: Signature, part: String) {
    val graphic = signature.design.obj(part)
    val attachment = graphic.text("attachmentId")
    if (!mailIdentifier(attachment)) return
    val library = (signature.catalog.rows("images") + signature.overview.rows("images"))
        .firstOrNull { it.text("attachmentId") == attachment }?.text("imageId").orEmpty()
    val path = if (mailIdentifier(library)) "/api/email-signature/images/$library" else "/api/attachments/$attachment"
    val cache = LocalContext.current.cacheDir
    var retry by remember(path) { mutableIntStateOf(0) }
    val preview = readPageWithPolicy(path to LocalGrantRevision.current, retry, true) {
        session.attachmentImage(path, cache).asImageBitmap()
    }
    val image = preview.value
    if (image != null) OutreachImage(image, graphic.text("alt").ifBlank { signature.template.clientMarketingLabel() },
        NessieSize.avatarXxl)
    else if (preview.failed) NessieErrorState(session.copy("Could not read the selected file."),
        layout = NessieStateLayout.Inline, onRetry = { retry++ })
}
