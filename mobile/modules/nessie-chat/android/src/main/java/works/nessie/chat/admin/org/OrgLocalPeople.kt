package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private val localRoles = listOf("admin", "member", "viewer")

private fun localRole(session: AdminSession, role: String): String =
    if (role == "owner" || role in localRoles) session.adminText("settings.people.${role}") else role

private fun roleOptions(session: AdminSession) = localRoles.map { NessieOption(it, localRole(session, it)) }

/** Whose rows are on screen, and what may be done to them. */
private class LocalScope(
    val session: AdminSession, val everyone: Boolean, val team: OrgTeamRef?, val permissions: JSONObject,
) {
    val managesSections get() = !everyone && team != null && team.id == session.viewer.teamId &&
        session.viewer.teamInterface != "family" && permissions.optBoolean("manageSections")
    val teamName get() = team?.name ?: session.adminText("operations.adminPages.teamPlaceholder")
}

/** The roster of an install without a sign-in provider: its own rows. */
@Composable
internal fun OrgLocalPeople(session: AdminSession, organisation: Boolean, team: OrgTeamRef?) {
    var everyone by remember {
        mutableStateOf(team == null || (organisation && session.query["tab"] == "organisation"))
    }
    var inactive by remember { mutableStateOf(session.query["status"] == "deactivated") }
    var agents by remember { mutableStateOf(emptyList<JSONObject>()) }
    var paused by remember { mutableIntStateOf(0) }
    var notice by remember { mutableStateOf<String?>(null) }
    var revision by remember { mutableIntStateOf(0) }
    // The people and the agents they keep are the organisation's picture; a team's roster shows only its people.
    LaunchedEffect(everyone) {
        if (!everyone) return@LaunchedEffect
        agents = quietly { session.envelope(OrgAgentChoices.PATH) }.rows("data").filter {
            it.text("parentAgentId").isEmpty() && !it.optBoolean("systemManaged") &&
                it.text("agentKind") != "personal_assistant"
        }
        if (session.viewer.isOwnerOrAdmin) {
            paused = quietly { session.get("/api/v1/agents/paused-private-count") }.optInt("count")
        }
    }
    if (team != null && organisation) NessieTabStrip(everyone, {
        everyone = it
        inactive = false
        notice = null
    }, listOf(NessieTab(false, session.adminText("settings.members.title")),
        NessieTab(true, session.adminText("settings.members.everyoneCompact"))))
    notice?.let { OrgNote(it, NessieTone.Success) }
    val path = "/api/v1/identity/people?status=" + (if (inactive) "DEACTIVATED" else "ACTIVE") +
        if (everyone) "" else team?.query(first = false).orEmpty()
    key(revision) {
        OrgCursorPages(session, path, session.adminText("operations.adminPages.peopleLoadFailed")) { answer, reload ->
            val scope = LocalScope(session, everyone, team, answer.obj("data").obj("permissions"))
            Controls(scope, inactive, { inactive = it }) {
                notice = it
                revision++
            }
            LocalRows(scope, answer.obj("data").rows("items"), inactive, agents, reload)
            if (everyone) Unowned(session, agents.filter { it.text("ownerUserId").isEmpty() }, paused)
        }
    }
}

/** A read the page does without: an empty answer when it fails. */
private suspend fun quietly(read: suspend () -> JSONObject): JSONObject = try {
    read()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    JSONObject()
}

@Composable
private fun Controls(scope: LocalScope, inactive: Boolean, show: (Boolean) -> Unit, added: (String) -> Unit) {
    val session = scope.session
    val team = scope.team
    var adding by remember { mutableStateOf(false) }
    var defaults by remember { mutableStateOf(false) }
    val allowed = scope.permissions.optBoolean(if (scope.everyone) "addMember" else "addToTeam")
    NessieSection(footer = when {
        allowed -> null
        scope.everyone -> session.adminText("operations.adminPages.addMemberRefusal")
        else -> session.adminText("operations.adminPages.addToTeamRefusal")
    }) {
        NessieSwitchRow(session.adminText("settings.members.showInactive"), inactive, show)
        if (scope.managesSections) NessieListRow(session.adminText("settings.sectionAccess.defaults"),
            leading = NessieRowLeading.Icon(NessieIconName.ShieldCheck), accessory = NessieRowAccessory.Chevron,
            onClick = { defaults = true })
    }
    if (allowed) OrgButton(if (scope.everyone) session.adminText("operations.adminPages.addMember")
        else session.adminText("operations.adminPages.addToTeam"), primary = true) { adding = true }
    if (defaults && team != null) OrgSectionAccess(session, team.id) { defaults = false }
    if (adding) NessieSheet(if (scope.everyone) session.adminText("settings.people.addMember")
        else session.adminText("settings.people.addToTeam"), isPresented = true, onClose = { adding = false },
        size = NessieSheetSize.Large) {
        val done: (String) -> Unit = {
            adding = false
            added(it)
        }
        if (scope.everyone) NewPerson(session, done)
        else if (team != null) AddLocalPerson(session, team, done)
    }
}

@Composable
private fun LocalRows(
    scope: LocalScope, people: List<JSONObject>, inactive: Boolean, agents: List<JSONObject>, reload: () -> Unit,
) {
    val session = scope.session
    var chosen by remember { mutableStateOf<JSONObject?>(null) }
    if (people.isEmpty()) NessieEmptyState(when {
        inactive -> session.adminText("operations.adminPages.deactivatedEmpty")
        scope.everyone -> session.adminText("operations.adminPages.peopleEmpty")
        else -> session.adminText("operations.adminPages.teamPeopleEmpty", "team" to scope.teamName)
    }, icon = NessieIconName.Users)
    else NessieSection {
        for (person in people) key(person.text("userId")) {
            val inTeam = person.text("teamRole")
            val role = if (!scope.everyone && inTeam.isNotEmpty())
                session.adminText("settings.people.roleInTeam", "role" to localRole(session, inTeam))
                else localRole(session, person.text("orgRole"))
            val teams = if (!scope.everyone) "" else
                OrgPerson.teams(person, session.adminText("settings.people.noTeam"))
            OrgFaceRow(session, person.text("displayName"), OrgPerson.pictures(person, team = false),
                subtitle = listOf(person.text("email"), role, teams).filter(String::isNotEmpty).joinToString(" · "),
                meta = if (person.text("userId") == session.viewer.userId) session.adminText("settings.people.you")
                else null) { chosen = person }
        }
    }
    chosen?.let { person ->
        NessieSheet(person.text("displayName"), isPresented = true, onClose = { chosen = null },
            size = NessieSheetSize.Large) {
            LocalPerson(scope, person, agents.filter { it.text("ownerUserId") == person.text("userId") }, reload) {
                chosen = null
            }
        }
    }
}

@Composable
private fun Unowned(session: AdminSession, shared: List<JSONObject>, paused: Int) {
    if (paused > 0) NessieSection {
        NessieListRow(OrgWords.adminPlural("agents.members.pausedPrivateAgents", session, paused),
            subtitle = session.adminText("agents.members.pausedPrivateAgentsExplanation"),
            leading = NessieRowLeading.Icon(NessieIconName.Pause), subtitleLines = 4)
    }
    if (shared.isNotEmpty()) NessieSection(title = session.adminText("operations.adminPages.teamManagedAgents")) {
        for (agent in shared) key(agent.id) { AgentRow(session, agent) {} }
    }
}

@Composable
private fun AgentRow(session: AdminSession, agent: JSONObject, leave: () -> Unit) {
    val picture = agent.text("avatarAttachmentId")
    OrgFaceRow(session, agent.text("name"),
        if (picture.isEmpty()) emptyList() else listOf("/api/attachments/" + segment(picture)),
        subtitle = agent.text("role"), shape = NessieAvatarShape.Tile) {
        leave()
        session.open("/admin/agents/" + segment(agent.id))
    }
}

@Composable
private fun LocalPerson(
    scope: LocalScope, person: JSONObject, agents: List<JSONObject>, changed: () -> Unit, close: () -> Unit,
) {
    val session = scope.session
    val action = rememberOrgAction()
    val userId = person.text("userId")
    val name = person.text("displayName")
    val other = userId != session.viewer.userId
    val active = person.text("status") != "DEACTIVATED"
    val manageable = scope.everyone && other && person.text("orgRole") != "owner" &&
        scope.permissions.optBoolean("changeRole")
    var role by remember { mutableStateOf(person.text("orgRole")) }
    val noTeam = session.adminText("settings.people.noTeam")
    NessieSection(footer = if (active) null else session.adminText("settings.people.deactivated")) {
        OrgFaceRow(session, name, OrgPerson.pictures(person, team = false), subtitle = person.text("email"))
        if (scope.everyone) NessieValueRow(session.adminText("shell.teams.team"), OrgPerson.teams(person, noTeam))
        if (!scope.everyone || !manageable || !active) NessieValueRow(session.adminText("settings.people.role"),
            localRole(session, person.text(if (scope.everyone) "orgRole" else "teamRole")))
    }
    if (manageable && active) OrgSelect(session.adminText("settings.people.role"), role, roleOptions(session)) { next ->
        val before = role
        role = next
        action.run("role", {
            role = before
            session.orgMessage(it, session.adminText("settings.people.changeRoleFailed"))
        }, queues = true) {
            role = next
            session.patch("/api/v1/identity/users/" + segment(userId), orgBody("role" to next))
            changed()
        }
    }
    if (scope.everyone) {
        if (agents.isEmpty()) OrgNote(session.adminText("agents.members.noAgents"))
        else NessieSection { for (agent in agents) key(agent.id) { AgentRow(session, agent, close) } }
    }
    if (active) LocalAccess(scope, person, other, close)
    OrgSaved(session, action)
    if (scope.everyone && other && active && scope.permissions.optBoolean("transferOwnership")) {
        OrgTransferOwnership(session, userId, name, close)
    }
    if (manageable) AccessSwitch(session, action, userId, name, active) {
        changed()
        close()
    }
}

/** Takes somebody's access away or gives it back, after asking. */
@Composable
private fun AccessSwitch(
    session: AdminSession, action: OrgAction, userId: String, name: String, active: Boolean, done: () -> Unit,
) {
    var asking by remember { mutableStateOf(false) }
    val title = if (active) session.adminText("settings.people.deactivate")
        else session.adminText("settings.people.reactivate")
    OrgButton(title, destructive = active, enabled = !action.busy) { asking = true }
    NessieConfirm(asking, name, title, session.adminText("common.cancel"), onConfirm = {
        asking = false
        val failure = session.adminText("settings.people.memberUpdateFailed")
        action.run("access", { session.orgMessage(it, failure) }) {
            session.post("/api/v1/identity/users/" + segment(userId) + if (active) "/deactivate" else "/reactivate")
            done()
        }
    }, onDismiss = { asking = false }, message = if (active)
        session.adminText("settings.members.details.deactivateBody")
        else session.adminText("settings.members.details.reactivateBody"), destructive = active)
}

@Composable
private fun LocalAccess(scope: LocalScope, person: JSONObject, other: Boolean, close: () -> Unit) {
    val session = scope.session
    val team = scope.team
    var sections by remember { mutableStateOf(false) }
    var supervising by remember { mutableStateOf(false) }
    val supervises = !scope.everyone && session.viewer.isOwnerOrAdmin && other &&
        !OrgPerson.isAdministrator(person.text("orgRole")) && !OrgPerson.isAdministrator(person.text("teamRole"))
    if (scope.managesSections || supervises) NessieSection {
        if (scope.managesSections) NessieListRow(session.adminText("settings.sectionAccess.personal"),
            leading = NessieRowLeading.Icon(NessieIconName.ShieldCheck), accessory = NessieRowAccessory.Chevron,
            onClick = { sections = true })
        if (supervises) NessieListRow(session.adminText("settings.supervision.title"),
            leading = NessieRowLeading.Icon(NessieIconName.ShieldAlert), accessory = NessieRowAccessory.Chevron,
            onClick = { supervising = true })
    }
    if (sections && team != null) {
        OrgSectionAccess(session, team.id, person.text("userId")) { sections = false }
    }
    if (supervising) OrgSupervision(session, person.text("userId"), person.text("displayName"), leave = close) {
        supervising = false
    }
}

/** Adds somebody who is already on this install to the team. */
@Composable
private fun AddLocalPerson(session: AdminSession, team: OrgTeamRef, done: (String) -> Unit) {
    val action = rememberOrgAction()
    var chosen by remember { mutableStateOf("") }
    OrgNote(session.adminText("settings.people.addToTeamDescription", "value" to team.name))
    OrgLoaded(session, "/api/v1/identity/people?status=ACTIVE&direction=forward&limit=100",
        session.adminText("settings.people.peopleLoadFailed")) { answer, reload ->
        val people = answer.obj("data").rows("items").filter { person ->
            person.rows("teams").none { it.id == team.id }
        }
        val person = people.firstOrNull { it.text("userId") == chosen }
        if (people.isEmpty()) NessieEmptyState(
            session.adminText("settings.people.everyoneAlreadyInTeam", "value" to team.name),
            icon = NessieIconName.Users)
        else {
            NessieSection {
                OrgPickRow(session, session.adminText("settings.people.person"), chosen, people.map {
                    NessieOption(it.text("userId"), it.text("displayName"), detail = it.text("email"))
                }, empty = session.adminText("settings.people.chooseSomebody")) { chosen = it }
            }
            OrgProblem(session, action)
            OrgButton(if (action.busy) session.adminText("settings.people.adding")
                else session.adminText("settings.people.addToTeam"), primary = true, loading = action.busy,
                enabled = person != null) {
                action.run("add", {
                    if (it.orgCode == "USER_ALREADY_IN_TEAM") reload()
                    session.orgMessage(it, session.adminText("settings.people.addToTeamFailed"))
                }) {
                    session.post("/api/v1/identity/teams/" + segment(team.id) + "/members",
                        orgBody("role" to "member", "userId" to chosen))
                    done(session.adminText("settings.members.feedback.memberAddedBody",
                        "name" to person?.text("displayName").orEmpty(), "team" to team.name))
                }
            }
        }
    }
}

/** A new person, who signs in with the email and password given here. */
@Composable
private fun NewPerson(session: AdminSession, done: (String) -> Unit) {
    val action = rememberOrgAction()
    var name by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var role by remember { mutableStateOf("member") }
    var checked by remember { mutableStateOf(false) }
    val address = email.trim()
    val emailProblem = when {
        address.isEmpty() -> session.adminText("settings.people.emailRequired")
        !OrgPerson.reachable(address) -> session.adminText("settings.people.emailInvalid")
        else -> null
    }
    val help = session.adminText("settings.people.passwordLength")
    OrgNote(session.adminText("settings.people.localCredentials"))
    OrgField(session.adminText("settings.people.displayName"), name, { name = it })
    OrgField(session.adminText("settings.people.email"), email, { email = it }, required = true,
        error = emailProblem.takeIf { checked }, keyboard = OrgEmailKeyboard)
    OrgField(session.adminText("settings.people.password"), password, { password = it }, required = true, help = help,
        error = help.takeIf { checked && password.length < 8 }, secure = true)
    OrgSelect(session.adminText("settings.people.role"), role, roleOptions(session)) { role = it }
    OrgProblem(session, action)
    OrgButton(if (action.busy) session.adminText("settings.people.adding")
        else session.adminText("settings.people.addMember"), primary = true, loading = action.busy) {
        checked = true
        if (emailProblem == null && password.length >= 8) action.run("add", {
            session.orgMessage(it, session.adminText("settings.people.addMemberFailed"))
        }) {
            session.post("/api/v1/identity/users",
                orgBody("displayName" to name, "email" to email, "password" to password, "role" to role))
            done(session.adminText("settings.people.memberAddedBody", "name" to name.ifEmpty { address }))
        }
    }
}
