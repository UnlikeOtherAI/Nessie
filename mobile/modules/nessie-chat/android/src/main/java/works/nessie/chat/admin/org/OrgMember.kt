package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private enum class Ending(val verb: String) { Remove("remove"), Deactivate("deactivate"), Reactivate("reactivate") }

/**
 * One member: their role, their teams, what they may open, supervision, and taking their access away.
 * Each change saves as it is made; leaving a team, losing access and handing over ownership ask first.
 */
@Composable
internal fun OrgMember(
    session: AdminSession, member: JSONObject, whole: Boolean, team: OrgTeamRef?, permissions: JSONObject,
    changed: () -> Unit, close: () -> Unit,
) {
    val action = rememberOrgAction()
    val name = OrgPerson.name(session, member)
    val owner = member.text("teamRole") == "owner" || member.text("orgRole") == "owner"
    val active = member.text("status") == "ACTIVE"
    val own = member.text("userId") == session.viewer.userId
    NessieSheet(name, isPresented = true, onClose = close, size = NessieSheetSize.Large) {
        NessieSection(footer = if (whole) session.adminText("settings.members.details.organizationDescription")
            else session.adminText("settings.members.details.teamDescription")) {
            OrgFaceRow(session, name, OrgPerson.pictures(member, team = !whole), subtitle = member.text("email"))
        }
        if (owner) OrgNote(session.adminText("settings.members.details.ownsOrganization"))
        else RolePicker(session, member, whole, team, permissions, action, changed)
        if (whole) MemberTeams(session, member.text("uoaSub"), changed)
        else MemberAccess(session, member, team, permissions, active, own, close)
        if (whole) {
            if (member.text("userId").isEmpty()) OrgNote(session.adminText("settings.members.details.localOllamaHint"))
            else MemberInference(session, member.text("userId"))
        }
        OrgSaved(session, action)
        if (whole && permissions.optBoolean("transferOwnership") && active && !own) {
            OrgTransferOwnership(session, member.text("uoaSub"), name, close)
        }
        if (!whole && !owner) Endings(session, member, name, team, permissions, active) {
            changed()
            close()
        }
    }
}

private fun memberPath(member: JSONObject) = "/api/v1/identity/team/members/" + segment(member.text("uoaSub"))

@Composable
private fun RolePicker(
    session: AdminSession, member: JSONObject, whole: Boolean, team: OrgTeamRef?, permissions: JSONObject,
    action: OrgAction, changed: () -> Unit,
) {
    val held = member.text(if (whole) "orgRole" else "teamRole")
    var role by remember { mutableStateOf(held) }
    // A full member is never turned into a guest.
    val offered = permissions.orgStrings(if (whole) "orgRoleOptions" else "teamRoleOptions")
        .filter { !it.equals("guest", ignoreCase = true) }
    val roles = if (whole || held.isEmpty() || held in offered) offered else listOf(held) + offered
    val label = if (whole) session.adminText("settings.members.details.organizationRole")
        else session.adminText("settings.members.details.role")
    val mayChange = permissions.optBoolean("changeMemberRole")
    if (!mayChange || roles.isEmpty()) {
        NessieSection(footer = if (mayChange) session.adminText("settings.members.details.noOtherRoles")
            else session.adminText("settings.members.details.rolePermissionDenied")) {
            NessieValueRow(label, OrgPerson.role(session, role))
        }
        return
    }
    val options = if (role.isEmpty() || role in roles) roles else listOf(role) + roles
    val path = if (whole) "/api/v1/identity/organization/members/${segment(member.text("uoaSub"))}/role"
        else memberPath(member) + "/role" + team?.query().orEmpty()
    OrgSelect(label, role, options.map { NessieOption(it, OrgPerson.role(session, it)) }) { next ->
        val before = role
        role = next
        action.run("role", {
            role = before
            session.orgMessage(it, session.adminText("settings.members.details.saveFailed"))
        }, queues = true) {
            role = next
            session.put(path, orgBody("role" to next))
            changed()
        }
    }
}

/** What somebody may open in this team, and the rules its admins set for them. */
@Composable
private fun MemberAccess(
    session: AdminSession, member: JSONObject, team: OrgTeamRef?, permissions: JSONObject, active: Boolean,
    own: Boolean, close: () -> Unit,
) {
    var sections by remember { mutableStateOf(false) }
    var supervising by remember { mutableStateOf(false) }
    if (team == null || team.id != session.viewer.teamId) return
    val limits = active && session.viewer.teamInterface != "family" && permissions.optBoolean("addMember")
    val supervises = session.viewer.isOwnerOrAdmin && !own && !OrgPerson.isAdministrator(member.text("teamRole")) &&
        !OrgPerson.isAdministrator(member.text("orgRole"))
    if (limits || supervises) NessieSection {
        if (limits) NessieListRow(session.adminText("settings.sectionAccess.personal"),
            leading = NessieRowLeading.Icon(NessieIconName.ShieldCheck), accessory = NessieRowAccessory.Chevron,
            onClick = { sections = true })
        if (supervises) NessieListRow(session.adminText("settings.supervision.title"),
            leading = NessieRowLeading.Icon(NessieIconName.ShieldAlert), accessory = NessieRowAccessory.Chevron,
            onClick = { supervising = true })
    }
    if (sections) OrgSectionAccess(session, team.id, member.text("uoaSub")) { sections = false }
    if (supervising) OrgSupervision(session, member.text("userId"), OrgPerson.name(session, member), leave = close) {
        supervising = false
    }
}

/** The teams somebody is in: one switch each, for whoever manages those teams. */
@Composable
private fun MemberTeams(session: AdminSession, subject: String, changed: () -> Unit) {
    val path = "/api/v1/identity/organization/members/${segment(subject)}/teams"
    val action = rememberOrgAction()
    OrgLoaded(session, path, session.adminText("settings.members.details.teamAccessLoadFailed")) { answer, _ ->
        val teams = answer.obj("data").rows("items")
        val editable = answer.obj("data").obj("permissions").optBoolean("changeTeamAccess")
        var chosen by remember {
            mutableStateOf(teams.filter { it.optBoolean("hasAccess") }.map { it.text("id") })
        }
        if (teams.isEmpty()) NessieEmptyState(session.adminText("settings.members.details.noManagedTeams"),
            icon = NessieIconName.Team)
        else NessieSection(title = session.adminText("settings.members.details.teamAccess")) {
            for (team in teams) key(team.text("id")) {
                val id = team.text("id")
                NessieSwitchRow(team.text("name"), id in chosen, { joins ->
                    val held = chosen
                    val next = if (joins) held + id else held - id
                    chosen = next
                    action.run("teams", {
                        chosen = held
                        session.orgMessage(it, session.adminText("settings.members.details.saveFailed"))
                    }, queues = true) {
                        chosen = next
                        session.put(path, orgBody("teamIds" to next))
                        changed()
                    }
                }, lockedReason = session.adminText("settings.members.details.teamPermissionDenied")
                    .takeIf { !editable })
            }
        }
        OrgSaved(session, action)
    }
}

private const val LOCAL_AGENTS = "inference.localAgents.enabled"

/** Whether this person may run AI on their own computers. */
@Composable
private fun MemberInference(session: AdminSession, userId: String) {
    val action = rememberOrgAction()
    OrgLoaded(session,
        "/api/v1/workflows/settings/scoped?keys=$LOCAL_AGENTS&scope=user&userId=" + adminQuery(userId),
        session.adminText("settingsConnections.models.policyLoadFailed")) { answer, reload ->
        val setting = answer.obj("data").rows("settings").firstOrNull { it.text("key") == LOCAL_AGENTS }
            ?: JSONObject()
        val enabled = setting.optBoolean("value")
        val summary = policySummary(session, setting.text("setAtScope"), enabled)
        val editable = setting.optBoolean("canEdit")
        NessieSection {
            NessieSwitchRow(session.adminText("settingsConnections.models.allowOwnComputers"), enabled, { next ->
                val failure = session.adminText("settingsConnections.models.policySaveFailed")
                action.run("inference", { session.orgMessage(it, failure) }) {
                    session.put("/api/v1/workflows/settings/scoped/$LOCAL_AGENTS", orgBody("scope" to "user",
                        "userId" to userId, "locked" to setting.optBoolean("lockedHere"), "value" to next))
                    reload()
                }
            }, detail = summary.takeIf { editable }, isBusy = action.busy,
                lockedReason = summary.takeIf { !editable })
        }
        OrgSaved(session, action)
    }
}

private fun policySummary(session: AdminSession, scope: String, enabled: Boolean): String = when (scope) {
    "" -> session.adminText("settingsConnections.localInference.policy.disabledUntilAdmin")
    "organization" -> if (enabled) session.adminText("settingsConnections.localInference.policy.enabledAtOrganisation")
        else session.adminText("settingsConnections.localInference.policy.disabledAtOrganisation")
    "team" -> if (enabled) session.adminText("settingsConnections.localInference.policy.enabledAtTeam")
        else session.adminText("settingsConnections.localInference.policy.disabledAtTeam")
    else -> if (enabled) session.adminText("settingsConnections.localInference.policy.enabledAtPerson")
        else session.adminText("settingsConnections.localInference.policy.disabledAtPerson")
}

@Composable
private fun Endings(
    session: AdminSession, member: JSONObject, name: String, team: OrgTeamRef?, permissions: JSONObject,
    active: Boolean, done: () -> Unit,
) {
    val action = rememberOrgAction()
    var asked by remember { mutableStateOf<Ending?>(null) }
    if (permissions.optBoolean("removeMember")) OrgButton(
        session.adminText("settings.members.details.removeFromTeam"), destructive = true, enabled = !action.busy) {
        asked = Ending.Remove
    }
    if (permissions.optBoolean(if (active) "deactivateMember" else "reactivateMember")) OrgButton(
        if (active) session.adminText("settings.members.details.deactivateInOrganization")
        else session.adminText("settings.members.details.reactivateInOrganization"),
        destructive = active, enabled = !action.busy) {
        asked = if (active) Ending.Deactivate else Ending.Reactivate
    }
    OrgProblem(session, action)
    val chosen = asked ?: return
    val who = "name" to name
    val (title, body, confirm) = when (chosen) {
        Ending.Remove -> Triple(session.adminText("settings.members.details.removeTitle", who),
            session.adminText("settings.members.details.removeBody"),
            session.adminText("settings.members.details.removeFromTeam"))
        Ending.Deactivate -> Triple(session.adminText("settings.members.details.deactivateTitle", who),
            session.adminText("settings.members.details.deactivateBody"),
            session.adminText("settings.members.details.deactivate"))
        Ending.Reactivate -> Triple(session.adminText("settings.members.details.reactivateTitle", who),
            session.adminText("settings.members.details.reactivateBody"),
            session.adminText("settings.members.details.reactivate"))
    }
    NessieConfirm(true, title, confirm, session.adminText("common.cancel"), onConfirm = {
        asked = null
        val failure = session.adminText("settings.members.details.actionFailed")
        action.run(chosen.verb, { session.orgMessage(it, failure) }) {
            val query = team?.query().orEmpty()
            if (chosen == Ending.Remove) session.delete(memberPath(member) + query)
            else session.post(memberPath(member) + "/" + chosen.verb + query)
            done()
        }
    }, onDismiss = { asked = null }, message = body, destructive = chosen != Ending.Reactivate)
}

/** Hands the organisation to somebody else. The person giving it away becomes an admin. */
@Composable
internal fun OrgTransferOwnership(session: AdminSession, memberId: String, name: String, done: () -> Unit) {
    val action = rememberOrgAction()
    var asking by remember { mutableStateOf(false) }
    OrgButton(session.adminText("settings.ownership.action"), loading = action.busy) { asking = true }
    OrgProblem(session, action)
    NessieConfirm(asking, session.adminText("settings.ownership.title", "name" to name),
        session.adminText("settings.ownership.confirm"), session.adminText("common.cancel"), onConfirm = {
            asking = false
            val failure = session.adminText("settings.ownership.failed")
            action.run("transfer", { session.orgMessage(it, failure) }) {
                session.post("/api/v1/identity/organization/ownership-transfer", orgBody("memberId" to memberId))
                session.refreshSession()
                done()
            }
        }, onDismiss = { asking = false }, message = session.adminText("settings.ownership.body", "name" to name))
}

/** The rail's order. The ones a team cannot close say so. */
private val railSections = listOf("channels", "comms", "finance", "projects", "dev", "knowledge", "admin", "search")
private val closableSections = railSections - setOf("channels", "knowledge")

/** Which sections a team opens: for everybody in it, or for one [subject]. */
@Composable
internal fun OrgSectionAccess(session: AdminSession, teamId: String, subject: String? = null, close: () -> Unit) {
    val action = rememberOrgAction()
    val failure = session.adminText("settings.members.details.saveFailed")
    val path = "/api/v1/identity/team/section-access?teamId=" + adminQuery(teamId) +
        subject?.let { "&subject=" + adminQuery(it) }.orEmpty()
    fun label(section: String) = if (section == "knowledge") session.adminText("shell.navigation.knowledgeRail")
        else session.adminText("shell.navigation.${section}")
    NessieSheet(if (subject == null) session.adminText("settings.sectionAccess.defaults")
        else session.adminText("settings.sectionAccess.personal"), isPresented = true, onClose = close,
        size = NessieSheetSize.Large) {
        OrgLoaded(session, path, failure) { answer, reload ->
            val defaults = answer.obj("data").orgStrings("defaults")
            val overrides = answer.obj("data").obj("overrides")
            OrgProblem(session, action)
            for (section in closableSections) key(section) {
                val standard = section in defaults
                val held = when {
                    subject == null -> standard.toString()
                    overrides.has(section) -> overrides.optBoolean(section).toString()
                    else -> "inherit"
                }
                OrgSelect(label(section), held, accessOptions(session, standard, subject != null),
                    enabled = !action.busy) { choice ->
                    action.run("section", { session.orgMessage(it, failure) }) {
                        session.patch(path, orgBody("section" to section,
                            "allowed" to if (choice == "inherit") null else choice == "true"))
                        reload()
                        session.refreshSession()
                    }
                }
            }
            NessieSection {
                for (section in railSections - closableSections.toSet()) key(section) {
                    NessieValueRow(label(section), session.adminText("settings.sectionAccess.always"))
                }
            }
        }
    }
}

private fun accessOptions(session: AdminSession, standard: Boolean, personal: Boolean) = buildList {
    if (personal) add(NessieOption("inherit", if (standard) session.adminText("settings.sectionAccess.inheritAllow")
        else session.adminText("settings.sectionAccess.inheritDeny")))
    add(NessieOption("true", session.adminText("settings.sectionAccess.allow")))
    add(NessieOption("false", session.adminText("settings.sectionAccess.deny")))
}
