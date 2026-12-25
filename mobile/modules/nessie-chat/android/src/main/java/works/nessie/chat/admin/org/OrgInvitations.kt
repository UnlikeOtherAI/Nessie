package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private enum class InviteMethod { Existing, Email, Guest }

internal val OrgEmailKeyboard = KeyboardOptions(keyboardType = KeyboardType.Email)

/** Adds people: somebody already in the organisation, somebody new by email, or a guest of chosen projects. */
@Composable
internal fun OrgInvite(
    session: AdminSession, whole: Boolean, team: OrgTeamRef?, guest: Boolean, close: () -> Unit,
    automatic: () -> Unit, done: (String) -> Unit,
) {
    var method by remember {
        mutableStateOf(if (whole) InviteMethod.Email else if (guest) InviteMethod.Guest else InviteMethod.Existing)
    }
    // An invitation of the organisation still names a team: the one on screen, or the one worked in.
    val target = team ?: OrgTeamRef(session.viewer.teamId, session.viewer.teamName).takeIf { it.id.isNotEmpty() }
    NessieSheet(session.adminText("settings.members.invite.title"), isPresented = true, onClose = close,
        size = NessieSheetSize.Large) {
        OrgNote(if (whole) session.adminText("settings.members.invite.organizationDescription",
            "team" to target?.name.orEmpty()) else session.adminText("settings.members.invite.teamDescription"))
        if (session.viewer.raw.obj("features").optBoolean("automaticMembership")) {
            OrgButton(session.adminText("settings.members.invite.setupAutomatic"), onClick = automatic)
        }
        if (!whole) NessieTabStrip(method, { method = it }, buildList {
            add(NessieTab(InviteMethod.Existing, session.adminText("settings.members.invite.organization")))
            add(NessieTab(InviteMethod.Email, session.adminText("settings.members.invite.byEmail")))
            if (session.viewer.teamInterface != "family") {
                add(NessieTab(InviteMethod.Guest, session.adminText("settings.members.guests.tab")))
            }
        })
        when (method) {
            InviteMethod.Existing -> AddMember(session, target, close, done)
            InviteMethod.Email -> InviteByEmail(session, whole, target, close, done)
            InviteMethod.Guest -> OrgInviteGuest(session, team, close, done)
        }
    }
}

/** Finds somebody already in the organisation and adds them to the team. */
@Composable
private fun AddMember(session: AdminSession, team: OrgTeamRef?, close: () -> Unit, done: (String) -> Unit) {
    val action = rememberOrgAction()
    var search by remember { mutableStateOf("") }
    // What the results on screen answer.
    var asked by remember { mutableStateOf("") }
    LaunchedEffect(search) {
        delay(250)
        asked = search.trim()
    }
    OrgField(session.adminText("settings.members.invite.searchOrganization"), search, { search = it },
        placeholder = session.adminText("settings.members.invite.namePlaceholder"))
    OrgSeatProblem(session, action, close)
    if (asked.isEmpty()) return
    OrgLoaded(session, "/api/v1/identity/team/members/candidates?limit=20&q=" + adminQuery(asked) +
        team?.query(first = false).orEmpty(), session.adminText("settings.members.invite.searchFailed")) { answer, _ ->
        val people = answer.obj("data").rows("items")
        val allowed = answer.obj("data").obj("permissions").optBoolean("addMember")
        if (people.isEmpty()) NessieEmptyState(session.adminText("settings.members.invite.searchEmpty"),
            icon = NessieIconName.Search)
        else NessieSection {
            for (person in people) key(person.text("uoaSub")) {
                val name = OrgPerson.name(person.text("displayName"), person.text("email"))
                    ?: session.adminText("settings.members.invite.newMember")
                val add = {
                    action.run("add", { session.orgMessage(it) }) {
                        session.post("/api/v1/identity/team/members" + team?.query().orEmpty(),
                            orgBody("uoaSub" to person.text("uoaSub")))
                        done(session.adminText("settings.members.feedback.memberAddedBody", "name" to name,
                            "team" to (team?.name ?: session.adminText("settings.members.feedback.yourTeam"))))
                    }
                }
                OrgFaceRow(session, OrgPerson.name(session, person), OrgPerson.pictures(person, team = true),
                    subtitle = person.text("email"), onClick = add.takeIf { allowed && !action.busy })
            }
        }
    }
}

/** Invites a new person by email, supervised from the moment they join when a team's admin says so. */
@Composable
private fun InviteByEmail(
    session: AdminSession, whole: Boolean, team: OrgTeamRef?, close: () -> Unit, done: (String) -> Unit,
) {
    val action = rememberOrgAction()
    var email by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var supervised by remember { mutableStateOf(false) }
    var ageBand by remember { mutableStateOf("") }
    var invalid by remember { mutableStateOf<String?>(null) }
    val maySupervise = !whole && session.viewer.isOwnerOrAdmin
    OrgField(session.adminText("settings.members.invite.email"), email, {
        email = it
        invalid = null
    }, required = true, error = invalid, keyboard = OrgEmailKeyboard)
    OrgField(session.adminText("settings.members.invite.nameOptional"), name, { name = it }, limit = 120)
    if (maySupervise) {
        NessieSection {
            NessieSwitchRow(session.adminText("settings.members.invite.supervised"), supervised, { supervised = it },
                detail = session.adminText("settings.members.invite.supervisedHint"))
        }
        if (supervised) OrgSelect(session.adminText("settings.supervision.ageBand"), ageBand,
            orgAgeOptions(session)) { ageBand = it }
    }
    OrgSeatProblem(session, action, close)
    OrgButton(session.adminText("settings.members.invite.send"), primary = true, loading = action.busy,
        enabled = !whole || team != null) {
        val address = email.trim()
        invalid = orgEmailProblem(session, address)
        if (invalid == null) action.run("send", { session.orgMessage(it) }) {
            val body = orgBody("email" to address)
            if (name.isNotBlank()) body.put("name", name.trim())
            if (whole && team != null) body.put("teamIds", org.json.JSONArray(listOf(team.id)))
            if (maySupervise && supervised) body.put("supervision", orgBody("ageBand" to ageBand.ifEmpty { null }))
            val answer = session.post(if (whole) "/api/v1/identity/organization/member-invitations"
                else "/api/v1/identity/team/invitations" + team?.query().orEmpty(), body)
            // One team cannot partly succeed: a refusal of it keeps the form as it is.
            if ((answer.optJSONArray("failedTeamIds")?.length() ?: 0) > 0) throw PageFailure("INVITATION_REFUSED",
                orgBody("message" to session.adminText("settings.members.invite.teamFailure")))
            done(session.adminText("settings.members.feedback.invitationSentBody", "email" to address,
                "teams" to (team?.name ?: session.adminText("settings.members.feedback.yourTeam"))))
        }
    }
}

internal fun orgEmailProblem(session: AdminSession, email: String): String? = when {
    email.isEmpty() -> session.adminText("settings.members.invite.emailRequired")
    !OrgPerson.reachable(email) -> session.adminText("settings.members.invite.emailInvalid")
    else -> null
}

/** The ages a supervised member may be marked with. */
internal fun orgAgeOptions(session: AdminSession): List<NessieOption<String>> =
    listOf(NessieOption("", session.adminText("settings.supervision.ageBandNone"))) +
        listOf("under-6", "6-7", "8-9", "10-12", "13-15", "16-17").map {
            NessieOption(it, session.adminText("settings.supervision.ageBands.${it}"))
        }

/** An invitation nobody has accepted yet: send it again, or take it back. */
@Composable
internal fun OrgPendingInvitation(
    session: AdminSession, whole: Boolean, team: OrgTeamRef?, invitation: JSONObject, manages: Boolean,
    close: () -> Unit, done: (String) -> Unit,
) {
    val action = rememberOrgAction()
    var cancelling by remember { mutableStateOf(false) }
    val email = invitation.text("email")
    val name = OrgPerson.name(invitation.text("name"), email)
        ?: session.adminText("settings.members.invitationDetails.thisPerson")
    val teamName = invitation.obj("team").text("name")
    val waiting = invitation.text("approvalStatus") == "pending"
    fun act(verb: String) = action.run(verb, {
        session.orgMessage(it, session.adminText("settings.members.invitationDetails.updateFailed"))
    }) {
        val id = segment(invitation.text("inviteId"))
        if (whole) {
            val teamId = invitation.obj("team").text("id")
            if (teamId.isEmpty()) throw PageFailure("TEAM_UNKNOWN",
                orgBody("message" to session.adminText("settings.members.invitationDetails.teamUnknown")))
            session.post("/api/v1/identity/organization/member-invitations/$id/$verb", orgBody("teamId" to teamId))
        } else session.post("/api/v1/identity/team/invitations/$id/$verb" + team?.query().orEmpty())
        val who = "who" to email.ifEmpty { name }
        done(if (verb == "resend") session.adminText("settings.members.feedback.invitationResentBody", who)
            else session.adminText("settings.members.feedback.invitationCancelledBody", who))
    }
    NessieSheet(session.adminText("settings.members.invitationDetails.title"), isPresented = true, onClose = close) {
        NessieSection {
            NessieListRow(name, subtitle = email, meta = teamName.ifEmpty { null },
                leading = NessieRowLeading.Icon(NessieIconName.Mail))
        }
        if (waiting) OrgNote(session.adminText("settings.members.invitationDetails.awaitingApproval"))
        OrgSeatProblem(session, action, close)
        if (manages && !waiting) {
            OrgButton(if (action.running == "resend") session.adminText("settings.members.invitationDetails.sending")
                else session.adminText("settings.members.invitationDetails.resend"),
                loading = action.running == "resend", enabled = !action.busy) { act("resend") }
            OrgButton(if (action.running == "revoke") session.adminText("settings.members.invitationDetails.cancelling")
                else session.adminText("settings.members.invitationDetails.cancel"), destructive = true,
                loading = action.running == "revoke", enabled = !action.busy) { cancelling = true }
        }
    }
    NessieConfirm(cancelling, session.adminText("settings.members.invitationDetails.cancelTitle"),
        session.adminText("settings.members.invitationDetails.cancel"),
        session.adminText("settings.members.invitationDetails.keep"), onConfirm = {
            cancelling = false
            act("revoke")
        }, onDismiss = { cancelling = false },
        message = session.adminText("settings.members.invitationDetails.cancelBody", "name" to name,
            "team" to teamName.ifEmpty { session.adminText("settings.team.team") }) + " " +
            session.adminText("settings.members.invitationDetails.inviteAgain"))
}
