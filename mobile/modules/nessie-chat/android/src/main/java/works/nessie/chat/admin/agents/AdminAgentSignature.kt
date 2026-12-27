package works.nessie.chat

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import org.json.JSONObject
import works.nessie.ui.*

private const val SIGNATURE_BASE = "/api/v1/comms/email-signature"

/** How emails from one address sign off, and whose details an agent's own replies carry. */
@Composable
internal fun AdminAgentSignature(
    session: AdminSession, mailbox: JSONObject, actions: AdminAgentActions, save: (Map<String, Any?>) -> Unit,
) {
    val settings = mailbox.obj("signature")
    var version by remember { mutableIntStateOf(0) }
    AdminAgentLoad(
        session, SIGNATURE_BASE, version, failure = session.adminText("emailSignatures.mailbox.loadError"),
    ) { answer ->
        val overview = answer.obj("data")
        val template = overview.obj("template")
        val design = template.obj("design")
        val configured = template.text("bodyMarkdown").isNotBlank() || design.text("smallPrint").isNotBlank() ||
            design.agentHolds("logo") || design.agentHolds("banner")
        AdminAgentLine(session.adminText("emailSignatures.mailbox.description"))
        AdminAgentProblem(actions)
        SignatureUse(session, settings, configured, overview.optBoolean("canManage"), actions, save)
        if (configured && settings.optBoolean("enabled")) {
            SignatureIdentity(session, settings, save)
            if (settings.text("agentIdentity") == "person") {
                SignaturePerson(session, mailbox, overview, version, save) { version++ }
            } else {
                SignatureAgentLine(session, settings, save)
                val line = settings.text("agentSubtitle")
                    .ifEmpty { session.adminText("emailSignatures.mailbox.subtitleDefault") }
                val name = mailbox.text("displayName")
                    .ifEmpty { session.adminText("emailSignatures.mailbox.agentFallbackName") }
                SignaturePreview(session, overview, null, mapOf(
                    "POSITION" to line, "FULL_NAME" to name, "EMAIL" to mailbox.text("address"),
                ))
            }
        }
    }
}

private fun signatureEditable(settings: JSONObject): Boolean = settings.opt("canManage") != false

@Composable
private fun SignatureUse(
    session: AdminSession, settings: JSONObject, configured: Boolean, manages: Boolean, actions: AdminAgentActions,
    save: (Map<String, Any?>) -> Unit,
) {
    val own = settings.text("source") == "address"
    val source = if (own) session.adminText("emailSignatures.mailbox.addressChoice")
    else session.adminText("emailSignatures.mailbox.followsCompany")
    val editable = signatureEditable(settings)
    NessieSection {
        if (configured) {
            NessieSwitchRow(
                session.adminText("emailSignatures.mailbox.use"), settings.optBoolean("enabled"),
                { save(mapOf("enabled" to it)) }, detail = source, isBusy = actions.busy == "signature",
                lockedReason = if (editable) null else source,
            )
        } else {
            NessieListRow(source, subtitle = session.adminText("emailSignatures.mailbox.noTemplate"))
        }
        if (manages) {
            NessieListRow(
                session.adminText("emailSignatures.mailbox.editTemplate"),
                leading = NessieRowLeading.Icon(NessieIconName.Pencil), accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/admin/email-addresses?tab=signature") },
            )
        }
    }
    if (editable && own) {
        AdminAgentButton(session.adminText("emailSignatures.mailbox.resetToCompany"), enabled = actions.busy == null) {
            save(mapOf("enabled" to null))
        }
    }
}

@Composable
private fun SignatureIdentity(session: AdminSession, settings: JSONObject, save: (Map<String, Any?>) -> Unit) {
    val current = settings.text("agentIdentity").ifEmpty { "agent" }
    val locked = if (signatureEditable(settings)) null else session.adminText("agents.email.readOnly")
    NessieSection(
        title = session.adminText("emailSignatures.mailbox.identityTitle"),
        footer = session.adminText("emailSignatures.mailbox.identityDescription"),
    ) {
        NessieChoiceRow(
            session.adminText("emailSignatures.mailbox.identityPerson"), current == "person",
            { if (current != "person") save(mapOf("agentIdentity" to "person")) }, lockedReason = locked,
        )
        NessieChoiceRow(
            session.adminText("emailSignatures.mailbox.identityAgent"), current == "agent",
            { if (current != "agent") save(mapOf("agentIdentity" to "agent")) }, lockedReason = locked,
        )
    }
}

@Composable
private fun SignatureAgentLine(session: AdminSession, settings: JSONObject, save: (Map<String, Any?>) -> Unit) {
    if (!signatureEditable(settings)) return
    val saved = settings.text("agentSubtitle")
    var typed by remember { mutableStateOf<String?>(null) }
    val words = typed ?: saved
    AdminAgentField(
        session.adminText("emailSignatures.mailbox.subtitleLabel"),
        help = session.adminText("emailSignatures.mailbox.subtitleHint"),
    ) { NessieTextField(words, { typed = it }, session.adminText("emailSignatures.mailbox.subtitleDefault")) }
    if (words != saved) {
        AdminAgentButton(
            session.adminText("emailSignatures.mailbox.subtitleSave"), variant = NessieButtonVariant.Primary,
        ) { save(mapOf("agentSubtitle" to words.trim().ifEmpty { null })) }
    }
}

@Composable
private fun SignaturePerson(
    session: AdminSession, mailbox: JSONObject, overview: JSONObject, version: Int,
    save: (Map<String, Any?>) -> Unit, onSaved: () -> Unit,
) {
    val settings = mailbox.obj("signature")
    val uoa = session.viewer.isUoa
    val editable = signatureEditable(settings)
    AdminAgentLoad(session, if (uoa) "/api/v1/identity/team/members" else "/api/v1/identity/users") { answer ->
        val rows = if (uoa) answer.obj("data").rows("items") else answer.rows("data")
        val options = rows.map { row ->
            val name = AdminAgentPeople.name(row.text("displayName"), row.text("email"))
            NessieOption(
                if (uoa) row.text("userId") else row.id, name ?: session.adminText("settings.members.unnamed"),
            )
        }.filter { it.value.isNotEmpty() }
        val person = options.firstOrNull { it.value == settings.text("contactUserId") }
        AdminAgentField(
            session.adminText("emailSignatures.mailbox.personLabel"),
            help = if (person == null) session.adminText("emailSignatures.mailbox.personMissing") else null,
        ) {
            NessieSelect(
                session.adminText("emailSignatures.mailbox.personPlaceholder"), person?.value,
                { save(mapOf("contactUserId" to it)) }, options, enabled = editable,
            )
        }
        if (person != null) {
            val path = SIGNATURE_BASE + "/values/" + segment(person.value)
            AdminAgentLoad(
                session, path, version, failure = session.adminText("emailSignatures.details.loadError"),
            ) { details ->
                val stored = details.obj("data").obj("values")
                if (editable) {
                    SignatureDetails(session, path, person.title, overview.rows("fields"), stored, onSaved)
                }
                // The name an email carries; the title also covers a person who has none.
                val signedName = rows.firstOrNull { (if (uoa) it.text("userId") else it.id) == person.value }
                    ?.text("displayName").orEmpty()
                val values = stored.keys().asSequence().associateWith { stored.text(it) }
                SignaturePreview(session, overview, person.title, values + mapOf(
                    "FULL_NAME" to signedName, "EMAIL" to mailbox.text("address"),
                ))
            }
        }
    }
}

/** One person's own signature details, the same wherever their signature is used. */
@Composable
private fun SignatureDetails(
    session: AdminSession, path: String, name: String, fields: List<JSONObject>, stored: JSONObject,
    onSaved: () -> Unit,
) {
    val actions = rememberAdminAgentActions(session)
    var typed by remember(path) { mutableStateOf(emptyMap<String, String>()) }
    var saved by remember(path) { mutableStateOf(false) }
    AdminAgentLine(
        session.adminText("emailSignatures.mailbox.personDetailsHint", "name" to name), role = NessieTextRole.Footnote,
    )
    if (fields.isEmpty()) AdminAgentNote(session.adminText("emailSignatures.details.noFields"))
    for (field in fields) key(field.id) {
        val key = field.text("key")
        AdminAgentField(field.text("label")) {
            NessieTextField(typed[key] ?: stored.text(key), {
                typed = typed + (key to it)
                saved = false
            }, "")
        }
    }
    AdminAgentProblem(actions)
    if (saved) AdminAgentNote(session.adminText("emailSignatures.details.saved"), tone = NessieTone.Success)
    if (typed.isNotEmpty()) {
        AdminAgentButton(
            session.adminText("emailSignatures.details.save"), variant = NessieButtonVariant.Primary,
            busy = actions.busy != null,
        ) {
            actions.run("details", session.adminText("emailSignatures.details.saveError")) {
                val values = fields.map { it.text("key") }
                    .associateWith { (typed[it] ?: stored.text(it)).trim() }.filterValues { it.isNotEmpty() }
                session.put(path, agentBody("values" to values))
                typed = emptyMap()
                saved = true
                onSaved()
            }
        }
    }
}

/** The company signature filled in with somebody's details. A line whose fields are all empty is left out. */
@Composable
private fun SignaturePreview(
    session: AdminSession, overview: JSONObject, person: String?, values: Map<String, String>,
) {
    val template = overview.obj("template")
    val design = template.obj("design")
    val words = resolveSignature(template.text("bodyMarkdown"), values).trim()
    val small = resolveSignature(design.text("smallPrint"), values).trim()
    NessieSectionHeader(session.adminText("emailSignatures.mailbox.previewTitle"))
    AdminAgentLine(
        if (person == null) session.adminText("emailSignatures.mailbox.previewAgent")
        else session.adminText("emailSignatures.mailbox.previewPerson", "name" to person),
        role = NessieTextRole.Footnote,
    )
    NessieSection {
        Column(
            Modifier.padding(vertical = NessieSpace.s16), verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        ) {
            SignatureGraphic(session, overview, design.obj("logo").text("attachmentId"))
            if (words.isNotEmpty()) AdminAgentMarkdown(session, words)
            SignatureGraphic(session, overview, design.obj("banner").text("attachmentId"))
            if (small.isNotEmpty()) AdminAgentLine(small, role = NessieTextRole.Footnote)
        }
    }
}

@Composable
private fun SignatureGraphic(session: AdminSession, overview: JSONObject, attachment: String) {
    if (attachment.isEmpty()) return
    val published = overview.rows("images").firstOrNull { it.text("attachmentId") == attachment }?.text("imageId")
    AdminAgentPhoto(
        session,
        if (published.isNullOrEmpty()) "/api/attachments/" + segment(attachment)
        else "/api/email-signature/images/" + segment(published),
    )
}

/** A picture this server keeps, drawn no larger than it is. */
@Composable
internal fun AdminAgentPhoto(session: AdminSession, path: String) {
    val cache = LocalTranscriptPictures.current ?: rememberPictures(session.page)
    val sent = rememberPersonPicture(cache, listOf(path))
    val picture by produceState<ImageBitmap?>(null, sent) {
        value = if (sent.startsWith("data:image/")) readingImage(sent, false, 1200) else null
    }
    val shown = picture ?: return
    val width = with(LocalDensity.current) { shown.width.toDp() }
    NessiePageMargin {
        Image(shown, contentDescription = null, Modifier.widthIn(max = width), contentScale = ContentScale.FillWidth)
    }
}
