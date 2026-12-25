package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private class AdminSignatureRead(
    val settings: JSONObject, val overview: JSONObject, val people: List<JSONObject>,
)

/** A colleague list is only needed to offer a choice; without one the screen still draws. */
private suspend fun adminSignaturePeople(session: AdminSession): List<JSONObject> = try {
    if (session.viewer.isUoa) {
        session.get("/api/v1/identity/team/members").rows("items")
    } else {
        adminPersonalList(session, "/api/v1/identity/users")
    }
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    emptyList()
}

/** Which signature mail from a connected mailbox carries, and whose details agent replies use. */
@Composable
internal fun AdminAccountSignature(session: AdminSession, accountId: String, address: String) {
    val actions = rememberActions()
    val path = ADMIN_ACCOUNTS_PATH + "/" + segment(accountId) + "/signature"
    AdminPersonalHint(session.adminText("emailSignatures.mailbox.description"))
    AdminPersonalProblem(actions.error)
    AdminPersonalLoad(
        session, "admin-mailbox-signature-$accountId", actions.version,
        load = {
            AdminSignatureRead(
                session.get(path), session.get(ADMIN_SIGNATURE_PATH), adminSignaturePeople(session))
        },
        failure = session.adminText("emailSignatures.mailbox.loadError"),
    ) { read ->
        AdminSignatureSettings(session, read, address, actions) { patch ->
            actions.adminSave(session, failure = session.adminText("emailSignatures.mailbox.saveError")) {
                session.put(path, patch)
            }
        }
    }
}

private fun adminPersonId(session: AdminSession, person: JSONObject): String =
    if (session.viewer.isUoa) person.text("userId") else person.id

private fun adminPersonName(session: AdminSession, person: JSONObject): String =
    person.text("displayName")
        .ifEmpty { person.text("email") }
        .ifEmpty { session.adminText("settings.members.unnamed") }

@Composable
private fun AdminSignatureSettings(
    session: AdminSession, read: AdminSignatureRead, address: String, actions: PageActions,
    change: (JSONObject) -> Unit,
) {
    val settings = read.settings
    val template = read.overview.optJSONObject("template")
    val configured = template != null && adminSignatureConfigured(template)
    val editable = settings.opt("canManage") != false
    val busy = actions.busy != null || !editable
    val agent = settings.text("agentIdentity") == "agent"
    val sourceWords = if (settings.text("source") == "company") {
        session.adminText("emailSignatures.mailbox.followsCompany")
    } else {
        session.adminText("emailSignatures.mailbox.addressChoice")
    }

    NessieSection {
        if (configured) {
            NessieSwitchRow(
                session.adminText("emailSignatures.mailbox.use"), settings.optBoolean("enabled"),
                { change(JSONObject().put("enabled", it)) },
                detail = sourceWords, lockedReason = if (editable) null else sourceWords)
        } else {
            NessieListRow(
                sourceWords, subtitle = session.adminText("emailSignatures.mailbox.noTemplate"),
                titleLines = 3, subtitleLines = 4)
        }
    }
    AdminPersonalButtons {
        if (read.overview.optBoolean("canManage")) {
            NessieButton(
                session.adminText("emailSignatures.mailbox.editTemplate"),
                { session.open("/admin/email-addresses?tab=signature") })
        }
        if (editable && settings.text("source") == "address") {
            NessieButton(
                session.adminText("emailSignatures.mailbox.resetToCompany"),
                { change(JSONObject().put("enabled", JSONObject.NULL)) }, enabled = !busy)
        }
    }
    if (template == null || !configured || !settings.optBoolean("enabled")) return

    val chosen = settings.text("contactUserId")
    val contact = if (agent || chosen.isEmpty()) {
        null
    } else {
        read.people.firstOrNull { adminPersonId(session, it) == chosen }
    }
    val identityTitle = session.adminText("emailSignatures.mailbox.identityTitle")
    AdminPersonalHint(session.adminText("emailSignatures.mailbox.identityDescription"))
    AdminPersonalField(identityTitle) {
        NessieSegmentedControl(
            identityTitle, settings.text("agentIdentity"),
            { if (!busy) change(JSONObject().put("agentIdentity", it)) },
            listOf(
                NessieOption("person", session.adminText("emailSignatures.mailbox.identityPerson")),
                NessieOption("agent", session.adminText("emailSignatures.mailbox.identityAgent"))))
    }
    if (agent && editable) AdminSignatureSubtitle(session, settings.text("agentSubtitle"), busy, change)
    if (!agent) AdminSignaturePerson(session, read, contact, chosen, busy, editable, change)

    NessieSectionHeader(session.adminText("emailSignatures.mailbox.previewTitle"))
    AdminPersonalHint(
        if (contact != null) {
            session.adminText(
                "emailSignatures.mailbox.previewPerson", "name" to adminPersonName(session, contact))
        } else {
            session.adminText("emailSignatures.mailbox.previewAgent")
        })
    val line = contact?.let { adminPersonName(session, it) }
        ?: settings.text("agentSubtitle")
            .ifEmpty { session.adminText("emailSignatures.mailbox.subtitleDefault") }
    NessieValueRow(address, line)
    AdminSignaturePreview(session, template)
}

@Composable
private fun AdminSignaturePerson(
    session: AdminSession, read: AdminSignatureRead, contact: JSONObject?, chosen: String, busy: Boolean,
    editable: Boolean, change: (JSONObject) -> Unit,
) {
    var choosing by remember { mutableStateOf(false) }
    val title = session.adminText("emailSignatures.mailbox.personLabel")
    val placeholder = session.adminText("emailSignatures.mailbox.personPlaceholder")
    NessieSection {
        NessieListRow(
            title, subtitle = contact?.let { adminPersonName(session, it) } ?: placeholder,
            accessory = if (busy) null else NessieRowAccessory.Chevron,
            onClick = { if (!busy) choosing = true })
    }
    NessieSelectSheet(
        title, choosing, { choosing = false },
        read.people.filter { adminPersonId(session, it).isNotEmpty() }
            .map { NessieOption(adminPersonId(session, it), adminPersonName(session, it)) },
        placeholder, chosen,
    ) { change(JSONObject().put("contactUserId", it)) }
    if (contact != null && editable) {
        AdminPersonalHint(
            session.adminText(
                "emailSignatures.mailbox.personDetailsHint", "name" to adminPersonName(session, contact)))
        val fields = read.overview.rows("fields")
        if (fields.isEmpty()) {
            AdminPersonalHint(session.adminText("emailSignatures.details.noFields"))
        } else {
            val person = adminPersonId(session, contact)
            key(person) { AdminSignatureDetails(session, person, fields) }
        }
    }
}

/** The line under an agent's name. */
@Composable
private fun AdminSignatureSubtitle(
    session: AdminSession, stored: String, busy: Boolean, change: (JSONObject) -> Unit,
) {
    var value by remember { mutableStateOf(stored) }
    AdminPersonalField(session.adminText("emailSignatures.mailbox.subtitleLabel")) {
        NessieTextField(
            value, { value = it }, session.adminText("emailSignatures.mailbox.subtitleDefault"))
    }
    AdminPersonalButtons {
        NessieButton(
            session.adminText("emailSignatures.mailbox.subtitleSave"),
            {
                val next = value.trim().take(200)
                change(JSONObject().put("agentSubtitle", adminPersonalValue(next.ifEmpty { null })))
            },
            enabled = !busy)
    }
}
