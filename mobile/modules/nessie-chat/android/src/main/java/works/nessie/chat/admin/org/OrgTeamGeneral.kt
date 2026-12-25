package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** A team's own identity and how it calls. UnlikeOtherAI stores the name, address and picture of a team it made. */
@Composable
internal fun OrgTeamGeneral(session: AdminSession, team: JSONObject, reload: () -> Unit) {
    val action = rememberOrgAction()
    val current = session.viewer.teamId == team.text("id")
    val managed = team.optBoolean("externallyManaged")
    // UnlikeOtherAI takes a rename only from inside the team.
    val renamable = current || !managed
    // The labels of this team's web address. A family's are generated and never shown.
    val address = session.viewer.raw.rows("uoaTeams").firstOrNull { it.optBoolean("active") }?.takeIf {
        current && it.text("teamSlug").isNotEmpty() && it.text("orgSlug").isNotEmpty() &&
            it.text("interface") != "family"
    }
    var name by remember(team.text("id")) { mutableStateOf(team.text("name")) }
    var slug by remember(team.text("id")) { mutableStateOf(address?.text("teamSlug").orEmpty()) }
    fun write(change: JSONObject) = action.run("save", {
        session.orgMessage(it, session.adminText("settings.team.saveFailed"))
    }) {
        val stored = session.patch("/api/v1/identity/teams/" + segment(team.text("id")), change)
        name = stored.text("name").ifEmpty { name }
        if (change.has("slug")) slug = stored.text("slug").ifEmpty { slug }
        // The team switcher labels its rows from the session.
        session.refreshSession()
        reload()
    }
    NessieSection(footer = when {
        !managed -> null
        renamable -> session.adminText("settings.team.renameHelp")
        else -> session.adminText("settings.team.renameInactiveHelp")
    }) {
        OrgLineField(session.adminText("settings.team.teamName"), name, { name = it },
            enabled = renamable && !action.busy) {
            val next = name.trim().ifEmpty { team.text("name") }
            name = next
            if (next != team.text("name")) write(orgBody("name" to next))
        }
    }
    if (address != null) TeamAddress(session, address, slug, { slug = it }, renamable && !action.busy) {
        write(orgBody("name" to team.text("name"), "slug" to slug.trim()))
    }
    OrgSaved(session, action)
    TeamCalls(session, team, reload)
    if (managed) TeamPicture(session, team, current)
    if (team.optBoolean("organizationWide") && !managed) NessieSection {
        NessieListRow(session.adminText("settings.members.local.people"),
            subtitle = session.adminText("settings.team.organizationWidePeople"),
            leading = NessieRowLeading.Icon(NessieIconName.Users), subtitleLines = 5)
    } else if (current) NessieSection {
        NessieListRow(session.adminText("settings.team.openPeople"),
            subtitle = session.adminText("settings.team.peopleDescription"),
            leading = NessieRowLeading.Icon(NessieIconName.Users), accessory = NessieRowAccessory.Chevron,
            onClick = { session.open("/admin/people") })
    }
    if (current && session.viewer.isUoa) OrgArchiveTeam(session)
}

@Composable
private fun TeamAddress(
    session: AdminSession, address: JSONObject, slug: String, onChange: (String) -> Unit, enabled: Boolean,
    change: () -> Unit,
) {
    var domain by remember { mutableStateOf("") }
    LaunchedEffect(session.page.route.origin) {
        try {
            val host = Uri.parse(session.page.route.origin).host.orEmpty()
            domain = session.get("/api/hosts/resolve?host=" + adminQuery(host)).text("teamHostBaseDomain")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // Without the domain there is no address to name, so none is offered.
        }
    }
    if (domain.isEmpty()) return
    val host = address.text("orgSlug") + "." + domain
    val held = address.text("teamSlug")
    val next = slug.trim()
    OrgField(session.adminText("settings.team.address"), slug, onChange, enabled = enabled,
        help = session.adminText("settings.team.addressHelp", "slug" to next.ifEmpty { "…" }, "domain" to host),
        placeholder = session.adminText("settings.team.addressPlaceholder"))
    if (next.isEmpty() || next == held) return
    OrgNote(session.adminText("settings.team.addressChange", "current" to "$held.$host", "next" to "$next.$host"),
        NessieTone.Warning)
    OrgButton(session.adminText("settings.team.changeAddress"), primary = true, enabled = enabled, onClick = change)
}

private val callProviders = listOf("google_meet" to "Google Meet", "jitsi" to "Jitsi",
    "microsoft_teams" to "Microsoft Teams")

/** The service a call started in this team makes its link with. */
@Composable
private fun TeamCalls(session: AdminSession, team: JSONObject, reload: () -> Unit) {
    val action = rememberOrgAction()
    val (available, missing) = callProviders.partition { team.obj("callProviderAvailability").optBoolean(it.first) }
    val held = team.text("callProvider")
    val reasons = missing.joinToString("\n") {
        session.adminText("settings.organization.providerUnavailable", "provider" to it.second)
    }
    NessieSection(title = session.adminText("settings.organization.calls"),
        footer = reasons.ifEmpty { null }.takeIf { available.isNotEmpty() }) {
        if (available.isEmpty()) NessieListRow(session.adminText("settings.organization.noCallProviders"),
            leading = NessieRowLeading.Icon(NessieIconName.PhoneOff))
        for ((id, title) in available) key(id) {
            NessieChoiceRow(title, isSelected = id == held, enabled = !action.busy, onClick = {
                val failure = session.adminText("settings.organization.providerSaveFailed")
                if (id != held) action.run("calls", { session.orgMessage(it, failure) }) {
                    session.patch("/api/v1/identity/teams/${segment(team.text("id"))}/settings",
                        orgBody("callProvider" to id))
                    reload()
                }
            })
        }
    }
    if (available.isNotEmpty()) NessiePageMargin {
        NessieText(session.adminText("settings.organization.callsCreateLink",
            "provider" to (callProviders.firstOrNull { it.first == held }?.second ?: held)),
            role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
    }
    OrgProblem(session, action)
}

private const val TEAM_PICTURE = "/api/v1/identity/team/avatar"

/** The picture UnlikeOtherAI holds for a team. It takes a change only from inside the team. */
@Composable
private fun TeamPicture(session: AdminSession, team: JSONObject, current: Boolean) {
    val action = rememberOrgAction()
    var revision by remember { mutableIntStateOf(0) }
    var removing by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }
    val editable = current && session.viewer.isOwnerOrAdmin
    val title = session.adminText("settings.team.avatar")
    val hint = session.adminText("settings.team.avatarFileHint")
    val read = if (current) TEAM_PICTURE else "/api/v1/identity/teams/${segment(team.text("id"))}/avatar"
    fun changed(message: String) {
        revision++
        notice = message
        session.teamPictureReplaced()
    }
    val choose = rememberOrgPhoto(session, team.text("name"), title, session.adminText("settings.team.uploadImage"),
        session.adminText("settings.team.avatarSaveFailed"),
        saved = { changed(session.adminText("settings.team.avatarUpdated")) }) { uri ->
        session.page.upload(uri, "team.png", "image/png", TEAM_PICTURE, method = "PUT")
    }
    NessieSection(footer = when {
        editable -> hint
        current -> session.adminText("settings.team.avatarOwnerOnly")
        else -> session.adminText("settings.team.avatarActiveTeamOnly")
    }) {
        OrgFaceRow(session, title, listOf(if (revision == 0) read else "$read?v=$revision"),
            subtitle = session.adminText("settings.team.avatarDescription", "team" to team.text("name")),
            shape = NessieAvatarShape.Tile, revision = revision)
        if (editable) {
            NessieListRow(session.adminText("settings.team.uploadImage"),
                leading = NessieRowLeading.Icon(NessieIconName.Upload, NessieTone.Accent),
                onClick = { if (!action.busy) choose() })
            NessieListRow(session.adminText("settings.common.remove"), destructive = true,
                leading = NessieRowLeading.Icon(NessieIconName.Trash, NessieTone.Danger),
                onClick = { if (!action.busy) removing = true })
        }
    }
    notice?.let { OrgNote(it, NessieTone.Success) }
    OrgProblem(session, action)
    NessieConfirm(removing, title, session.adminText("settings.common.remove"), session.adminText("common.cancel"),
        onConfirm = {
            removing = false
            notice = null
            val failure = session.adminText("settings.team.avatarRemoveFailed")
            action.run("remove", { session.orgMessage(it, failure) }) {
                session.delete(TEAM_PICTURE)
                changed(session.adminText("settings.team.avatarRemoved"))
            }
        }, onDismiss = { removing = false }, message = hint)
}
