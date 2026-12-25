package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Who the organisation is, the zone it works in, and its colours. */
@Composable
internal fun OrgOrganisation(session: AdminSession) =
    OrgScreen(session, session.adminText("settings.organization.organisation")) {
        var tab by remember {
            mutableStateOf(if (session.query["tab"] == "appearance") "appearance" else "profile")
        }
        OrgGate(session) { organization, reload ->
            NessieTabStrip(tab, { tab = it }, listOf(
                NessieTab("profile", session.adminText("settings.profile.title")),
                NessieTab("appearance", session.adminText("settings.appearance.title")),
            ))
            if (tab == "profile") OrgProfile(session, organization, reload) else OrgColours(session, organization)
        }
    }

@Composable
private fun OrgProfile(session: AdminSession, organization: JSONObject, reload: () -> Unit) {
    val managed = organization.optBoolean("nameManagedExternally")
    OrgName(session, organization, reload)
    OrgLogo(session, organization, reload)
    NessieSection(title = session.adminText("settings.organization.timeZone.title"),
        footer = session.adminText("settings.organization.timeZone.description")) {
        OrgZoneRow(session, "organization")
        if (session.viewer.teamId.isNotEmpty()) OrgZoneRow(session, "team")
    }
    if (managed || session.viewer.isOwnerOrAdmin) NessieSection {
        if (managed) NessieListRow(session.adminText("settings.enterprise.domain"),
            leading = NessieRowLeading.Icon(NessieIconName.Globe), accessory = NessieRowAccessory.Chevron,
            onClick = { session.open("/admin/enterprise") })
        if (session.viewer.isOwnerOrAdmin) NessieListRow(session.adminText("settings.sso.title"),
            subtitle = session.adminText("settings.sso.doorway"),
            leading = NessieRowLeading.Icon(NessieIconName.Key), accessory = NessieRowAccessory.Chevron,
            subtitleLines = 3, onClick = { session.open("/admin/security?tab=sso") })
    }
}

/** The name saves when it is left, once per change: a managed name is written to UnlikeOtherAI. */
@Composable
private fun OrgName(session: AdminSession, organization: JSONObject, reload: () -> Unit) {
    val action = rememberOrgAction()
    val current = organization.text("name")
    var name by remember(organization.text("id")) { mutableStateOf(current) }
    NessieSection(footer = session.adminText("settings.organization.managedNameHelp")
        .takeIf { organization.optBoolean("nameManagedExternally") }) {
        OrgLineField(session.adminText("settings.organization.organisationName"), name, { name = it },
            enabled = !action.busy) {
            val next = name.trim()
            // An organisation always has a name: an emptied field goes back to the one it has.
            if (next.isEmpty()) name = current
            else if (next != current) {
                name = next
                val failure = session.adminText("settings.organization.nameSaveFailed")
                action.run("name", { session.orgMessage(it, failure) }) {
                    session.patch("/api/v1/identity/organizations/current", orgBody("name" to next))
                    reload()
                }
            }
        }
    }
    OrgSaved(session, action)
}

@Composable
private fun OrgLogo(session: AdminSession, organization: JSONObject, reload: () -> Unit) {
    val action = rememberOrgAction()
    var removing by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }
    val attachment = organization.text("logoAttachmentId")
    val editable = organization.text("role") in setOf("owner", "admin")
    suspend fun write(id: String?) {
        session.patch("/api/v1/identity/organizations/current", orgBody("logoAttachmentId" to id))
    }
    val choose = rememberOrgPhoto(session, organization.text("name"),
        session.adminText("settings.organization.editLogo"), session.adminText("settings.organization.saveLogo"),
        session.adminText("settings.organization.logoSaveFailed"),
        saved = { notice = session.adminText("settings.organization.logoSaved"); reload() }) { uri ->
        write(session.page.upload(uri, "logo.png", "image/png").text("id"))
    }
    val remove = session.adminText("settings.organization.removeLogo")
    NessieSection(footer = if (editable) session.adminText("settings.organization.logoFileHint")
        else session.adminText("settings.organization.logoPermission")) {
        OrgFaceRow(session, session.adminText("settings.organization.companyLogo"),
            if (attachment.isEmpty()) emptyList() else listOf("/api/attachments/" + segment(attachment)),
            subtitle = session.adminText("settings.organization.logoDescription",
                "organization" to organization.text("name")), shape = NessieAvatarShape.Tile)
        if (editable) {
            NessieListRow(if (attachment.isEmpty()) session.adminText("settings.organization.uploadLogo")
                else session.adminText("settings.organization.replaceLogo"),
                leading = NessieRowLeading.Icon(NessieIconName.Upload, NessieTone.Accent),
                onClick = { if (!action.busy) choose() })
            if (attachment.isNotEmpty()) NessieListRow(remove,
                leading = NessieRowLeading.Icon(NessieIconName.Trash, NessieTone.Danger), destructive = true,
                onClick = { if (!action.busy) removing = true })
        }
    }
    notice?.let { OrgNote(it, NessieTone.Success) }
    OrgProblem(session, action)
    NessieConfirm(removing, remove, remove, session.adminText("common.cancel"), onConfirm = {
        removing = false
        notice = null
        val failure = session.adminText("settings.organization.logoRemoveFailed")
        action.run("remove", { session.orgMessage(it, failure) }) {
            write(null)
            notice = session.adminText("settings.organization.logoRemoved")
            reload()
        }
    }, onDismiss = { removing = false }, message = session.adminText("settings.organization.removeLogoConfirmation"))
}

/** The default zone of the organisation or of this team, saved as it is picked. */
@Composable
internal fun OrgZoneRow(session: AdminSession, scope: String) {
    val action = rememberOrgAction()
    val failure = session.adminText("settings.organization.timeZone.saveFailed")
    val team = scope == "team"
    val label = if (team) session.adminText("settings.organization.timeZone.team", "team" to session.viewer.teamName)
        else session.adminText("settings.organization.timeZone.organisation")
    val empty = if (team) session.adminText("settings.organization.timeZone.sameAsOrganisation")
        else session.adminText("settings.organization.timeZone.none")
    OrgLoaded(session, OrgSettings.path(listOf("clock.timeZone"), scope, session.viewer.teamId), failure) {
            answer, reload ->
        val setting = answer.obj("data").rows("settings").firstOrNull() ?: JSONObject()
        val own = if (setting.text("setAtScope") == scope) setting.obj("value").text("timeZone") else ""
        val zones = remember(own) { OrgFormat.timeZones(own).map { NessieOption(it, OrgFormat.timeZone(it)) } }
        OrgPickRow(session, label, own, listOf(NessieOption("", empty)) + zones, enabled = !action.busy) { zone ->
            action.run("zone", { failure }) {
                OrgSettings.write(session, "clock.timeZone", scope,
                    if (zone.isEmpty()) null else orgBody("timeZone" to zone))
                reload()
            }
        }
        OrgProblem(session, action)
    }
}

/** Settings an organisation or a team keeps, and which level each answer came from. */
internal object OrgSettings {
    fun path(keys: List<String>, scope: String, team: String): String =
        "/api/v1/workflows/settings/scoped?keys=" + adminQuery(keys.joinToString(",")) + "&scope=" + scope +
            if (scope == "team") "&teamId=" + adminQuery(team) else ""

    suspend fun write(session: AdminSession, key: String, scope: String, value: Any?) {
        val body = orgBody("scope" to scope, "locked" to false, "value" to value)
        if (scope == "team") body.put("teamId", session.viewer.teamId)
        session.put("/api/v1/workflows/settings/scoped/" + segment(key), body)
    }
}
