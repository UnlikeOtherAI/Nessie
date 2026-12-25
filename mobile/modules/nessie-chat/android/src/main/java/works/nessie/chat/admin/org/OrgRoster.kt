package works.nessie.chat

import androidx.compose.runtime.*
import java.util.Date
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private enum class RosterTab(val query: String) {
    Active("active"), Pending("pending"), Automatic("automatic"), Guests("guests"), Organisation("organisation")
}

/** What a roster shows and what may be done in it, shared by its tabs. */
private class RosterScope(
    val session: AdminSession, val team: OrgTeamRef?, val whole: Boolean, val permissions: JSONObject,
) {
    val mayAdd get() = permissions.optBoolean("addMember")
    val family get() = session.viewer.teamInterface == "family"
    val teamQuery get() = if (whole) "" else team?.query(first = false).orEmpty()
}

/**
 * The roster UnlikeOtherAI keeps: the team's members, invitations, guests and automatic access, and everybody
 * in the organisation for whoever administers it.
 */
@Composable
internal fun OrgRoster(session: AdminSession, organisation: Boolean, team: OrgTeamRef?) {
    val first = if (team == null) RosterTab.Organisation else RosterTab.Active
    var tab by remember {
        val asked = RosterTab.entries.firstOrNull { it.query == session.query["tab"] } ?: first
        val held = when (asked) {
            RosterTab.Pending, RosterTab.Automatic -> true
            RosterTab.Active, RosterTab.Guests -> team != null
            RosterTab.Organisation -> organisation
        }
        mutableStateOf(if (held) asked else first)
    }
    var inactive by remember { mutableStateOf(session.query["status"] == "deactivated") }
    var permissions by remember { mutableStateOf(JSONObject()) }
    var inviting by remember { mutableStateOf(false) }
    var invited by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }
    var revision by remember { mutableIntStateOf(0) }
    // The organisation's rows on Everyone, and its invitations for whoever administers it; otherwise the team's.
    val whole = tab == RosterTab.Organisation || (organisation && tab == RosterTab.Pending)
    val scope = RosterScope(session, team, whole, permissions)
    val move: (RosterTab) -> Unit = {
        if (it != tab) {
            tab = it
            inactive = false
            notice = null
        }
    }
    // UnlikeOtherAI's verdict on what this person may do, which decides the tabs as well as the actions.
    LaunchedEffect(whole) {
        try {
            permissions = session.get("/api/v1/identity/people?status=ACTIVE&direction=forward&limit=10" +
                scope.teamQuery).obj("permissions")
            if (!invited && permissions.optBoolean("addMember") && tab == first && session.query["invite"] == "1") {
                inviting = true
            }
            invited = true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The list below says what went wrong; without a verdict nothing is offered.
        }
    }
    NessieTabStrip(tab, move, rosterTabs(scope, organisation, tab))
    notice?.let { OrgNote(it, NessieTone.Success) }
    if (scope.mayAdd && tab != RosterTab.Automatic) OrgButton(
        if (tab == RosterTab.Guests) session.adminText("settings.members.guests.invite")
        else session.adminText("settings.members.invitePeople"), primary = true) { inviting = true }
    val changed: (String) -> Unit = {
        notice = it
        revision++
    }
    key(revision) {
        when (tab) {
            RosterTab.Active, RosterTab.Organisation -> People(scope, inactive) { inactive = it }
            RosterTab.Pending -> Pending(scope, changed)
            RosterTab.Guests -> if (team != null) OrgGuests(session, team, scope.mayAdd)
            RosterTab.Automatic -> OrgAutomaticMembership(session, team.takeIf { !organisation },
                session.query["automaticMembershipRule"])
        }
    }
    if (inviting) OrgInvite(session, whole, team, guest = tab == RosterTab.Guests, close = { inviting = false },
        automatic = {
            inviting = false
            move(RosterTab.Automatic)
        }) {
        inviting = false
        changed(it)
    }
}

private fun rosterTabs(scope: RosterScope, organisation: Boolean, tab: RosterTab) = buildList {
    val session = scope.session
    val everyone = NessieTab(RosterTab.Organisation, session.adminText("settings.members.everyoneCompact"))
    add(if (scope.team == null) everyone else NessieTab(RosterTab.Active, session.adminText("settings.members.title")))
    add(NessieTab(RosterTab.Pending, session.adminText("settings.members.pending")))
    if (session.viewer.raw.obj("features").optBoolean("automaticMembership") &&
        (organisation || scope.mayAdd || tab == RosterTab.Automatic)) {
        add(NessieTab(RosterTab.Automatic, session.adminText("settings.members.access")))
    }
    if (scope.team != null && !scope.family && (scope.mayAdd || tab == RosterTab.Guests)) {
        add(NessieTab(RosterTab.Guests, session.adminText("settings.members.guests.title")))
    }
    if (scope.team != null && organisation) add(everyone)
}

@Composable
private fun People(scope: RosterScope, inactive: Boolean, show: (Boolean) -> Unit) {
    val session = scope.session
    var defaults by remember { mutableStateOf(false) }
    NessieSection {
        NessieSwitchRow(session.adminText("settings.members.showInactive"), inactive, show)
        if (!scope.whole && scope.team?.id == session.viewer.teamId && !scope.family && scope.mayAdd) {
            NessieListRow(session.adminText("settings.sectionAccess.defaults"),
                leading = NessieRowLeading.Icon(NessieIconName.ShieldCheck),
                accessory = NessieRowAccessory.Chevron, onClick = { defaults = true })
        }
    }
    if (defaults && scope.team != null) OrgSectionAccess(session, scope.team.id) { defaults = false }
    OrgCursorPages(session,
        "/api/v1/identity/people?status=" + (if (inactive) "DEACTIVATED" else "ACTIVE") + scope.teamQuery,
        failure = session.adminText("settings.members.loadFailed"), refusal = {
            if (it.orgCode == "TEAM_NOT_LINKED") session.adminText("settings.members.teamNotLinked",
                "team" to (scope.team?.name ?: session.adminText("settings.team.team"))) else null
        }) { answer, reload ->
        val rows = answer.obj("data").rows("items")
        var member by remember { mutableStateOf<JSONObject?>(null) }
        if (rows.isEmpty()) NessieEmptyState(
            if (inactive) session.adminText("settings.members.noDeactivatedMembers")
            else session.adminText("settings.members.noActiveMembers"),
            message = if (inactive) session.adminText("settings.members.deactivatedHelp")
            else session.adminText("settings.members.inviteFirst"), icon = NessieIconName.Users)
        else NessieSection(title = if (inactive) session.adminText("settings.members.deactivatedMembers")
            else session.adminText("settings.members.activeMembers"),
            footer = footer(scope, if (inactive) "deactivated" else "active", answer)) {
            for (person in rows) key(person.text("uoaSub")) {
                OrgFaceRow(session, OrgPerson.name(session, person), OrgPerson.pictures(person, team = !scope.whole),
                    subtitle = memberLine(scope, person),
                    meta = session.adminText("settings.telephone.verified")
                        .takeIf { !scope.whole && person.text("telephoneNumber").isNotEmpty() }) { member = person }
            }
        }
        member?.let {
            OrgMember(session, it, scope.whole, scope.team, scope.permissions, changed = reload) { member = null }
        }
    }
}

private fun memberLine(scope: RosterScope, person: JSONObject): String {
    val role = person.text(if (scope.whole) "orgRole" else "teamRole")
    return listOf(person.text("email"), if (scope.whole) "" else person.text("telephoneNumber"),
        if (role.isEmpty()) "" else OrgPerson.role(scope.session, role),
        if (scope.whole && person.has("teams")) OrgPerson.teams(person,
            scope.session.adminText("settings.members.teamSection.noTeam")) else "")
        .filter(String::isNotEmpty).joinToString(" · ")
}

private fun footer(scope: RosterScope, list: String, answer: JSONObject): String {
    val place = if (scope.whole) "organization" else "team"
    val about = scope.session.adminText("settings.members.descriptions.${list}.${place}")
    val total = answer.obj("meta").orgNumber("total") ?: return about
    return about + " " + scope.session.adminText("settings.members.total",
        "count" to OrgFormat.number(scope.session, total))
}

@Composable
private fun Pending(scope: RosterScope, changed: (String) -> Unit) {
    val session = scope.session
    OrgCursorPages(session, if (scope.whole) "/api/v1/identity/organization/member-invitations"
        else "/api/v1/identity/team/invitations" + scope.team?.query().orEmpty(),
        failure = session.adminText("settings.members.invitationsLoadFailed")) { answer, _ ->
        val rows = answer.obj("data").rows("items")
        var chosen by remember { mutableStateOf<JSONObject?>(null) }
        if (rows.isEmpty()) NessieEmptyState(session.adminText("settings.members.noPendingInvitations"),
            message = session.adminText("settings.members.pendingHelp"), icon = NessieIconName.Mail)
        else NessieSection(title = session.adminText("settings.members.pendingInvitations"),
            footer = footer(scope, "pending", answer)) {
            for (invite in rows) key(invite.text("inviteId")) {
                NessieListRow(OrgPerson.name(invite.text("name"), invite.text("email"))
                    ?: session.adminText("settings.members.invitation"), subtitle = expiry(scope, invite),
                    leading = NessieRowLeading.Icon(NessieIconName.Mail), accessory = NessieRowAccessory.Chevron,
                    subtitleLines = 3, onClick = { chosen = invite })
            }
        }
        chosen?.let { invite ->
            OrgPendingInvitation(session, scope.whole, scope.team, invite, scope.mayAdd, close = { chosen = null }) {
                chosen = null
                changed(it)
            }
        }
    }
}

private fun expiry(scope: RosterScope, invite: JSONObject): String {
    val raw = invite.text("expiresAt")
    val day = "date" to OrgFormat.day(scope.session, raw)
    val expiry = when {
        raw.isEmpty() -> ""
        parseTime(raw)?.after(Date()) == false -> scope.session.adminText("settings.members.teamSection.expired", day)
        else -> scope.session.adminText("settings.members.teamSection.expires", day)
    }
    return listOf(invite.text("email"), if (scope.whole) invite.obj("team").text("name") else "", expiry)
        .filter(String::isNotEmpty).joinToString(" · ")
}
