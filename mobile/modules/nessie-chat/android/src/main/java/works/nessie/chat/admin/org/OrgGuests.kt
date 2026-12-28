package works.nessie.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

/** People from outside the team, who work in chosen projects only. */
@Composable
internal fun OrgGuests(session: AdminSession, team: OrgTeamRef, manages: Boolean) {
    val action = rememberOrgAction()
    OrgLoaded(session, "/api/v1/identity/team/guests" + team.query(),
        session.adminText("settings.members.guests.loadFailed"), discardOnFailure = true) { answer, reload ->
        val guests = answer.obj("data").rows("items")
        // Drop open confirmations together with the list on a failed read.
        var changing by remember(team.id, manages) { mutableStateOf<JSONObject?>(null) }
        var removing by remember(team.id, manages) { mutableStateOf<JSONObject?>(null) }
        fun current(held: JSONObject?) = held?.let { row ->
            guests.firstOrNull { it.text("uoaSub") == row.text("uoaSub") && it.toString() == row.toString() }
        }
        LaunchedEffect(answer) {
            changing = current(changing)
            removing = current(removing)
        }
        OrgProblem(session, action)
        if (guests.isEmpty()) NessieEmptyState(session.adminText("settings.members.guests.empty"),
            message = session.adminText("settings.members.guests.emptyHelp"), icon = NessieIconName.Users)
        else NessieSection(footer = session.adminText("settings.members.guests.description")) {
            for (guest in guests) key(guest.text("uoaSub")) {
                OrgMenuRow(if (!manages || action.busy) emptyList() else buildList {
                    if (guest.text("userId").isNotEmpty()) add(NessieMenuItem(
                        session.adminText("settings.members.guests.changeProjects"),
                        icon = NessieIconName.Pencil) { changing = guest })
                    add(NessieMenuItem(session.adminText("settings.members.guests.remove"),
                        icon = NessieIconName.UserMinus, destructive = true) { removing = guest })
                }) {
                    OrgFaceRow(session, OrgPerson.name(session, guest), OrgPerson.pictures(guest, team = true),
                        subtitle = guestLine(session, guest))
                }
            }
        }
        current(changing)?.let { guest ->
            GuestProjects(session, team, guest, answer.obj("data").rows("shareableProjects"),
                close = { changing = null }) {
                changing = null
                reload()
            }
        }
        current(removing)?.let { guest ->
            NessieConfirm(true, session.adminText("settings.members.guests.removeTitle",
                "name" to OrgPerson.name(session, guest)), session.adminText("settings.members.guests.remove"),
                session.adminText("common.cancel"), onConfirm = {
                    removing = null
                    val failure = session.adminText("settings.members.guests.removeFailed")
                    action.run("remove", { session.orgMessage(it, failure) }) {
                        session.delete("/api/v1/identity/team/guests/" + segment(guest.text("uoaSub")) + team.query())
                        reload()
                    }
                }, onDismiss = { removing = null }, message = session.adminText("settings.members.guests.removeBody"))
        }
    }
}

private fun guestLine(session: AdminSession, guest: JSONObject): String {
    val place = if (guest.text("userId").isEmpty()) session.adminText("settings.members.guests.notSignedIn")
        else guest.rows("projects").joinToString(", ") { it.text("name") }
    return listOf(guest.text("email"), place).filter(String::isNotEmpty).joinToString(" · ")
}

/** A row with what can be done to it at its end. */
@Composable
internal fun OrgMenuRow(items: List<NessieMenuItem>, row: @Composable () -> Unit) =
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { row() }
        if (items.isNotEmpty()) NessieMoreButton(listOf(items))
    }

private fun selectedGuestProjects(projects: List<JSONObject>, chosen: List<String>): List<String> {
    val available = projects.map { it.text("id") }.toSet()
    return chosen.filter { it in available }
}

/** The projects a guest works in. */
@Composable
private fun ProjectChoices(
    session: AdminSession, projects: List<JSONObject>, chosen: List<String>, error: String?,
    onChange: (List<String>) -> Unit,
) {
    if (projects.isEmpty()) NessieEmptyState(session.adminText("settings.members.guests.noShareable"),
        icon = NessieIconName.Folder)
    else NessieSection(title = session.adminText("settings.members.guests.projects"),
        footer = session.adminText("settings.members.guests.projectsHint")) {
        for (project in projects) key(project.text("id")) {
            val id = project.text("id")
            val isOn = id in chosen
            NessieChoiceRow(project.text("name"), isOn, { onChange(if (isOn) chosen - id else chosen + id) },
                kind = NessieChoiceKind.Multiple)
        }
    }
    error?.let { OrgNote(it, NessieTone.Danger) }
}

@Composable
private fun GuestProjects(
    session: AdminSession, team: OrgTeamRef, guest: JSONObject, shareable: List<JSONObject>, close: () -> Unit,
    done: () -> Unit,
) {
    val action = rememberOrgAction()
    val own = guest.rows("projects")
    // Every project the guest is in, and every one this person may share.
    val projects = shareable + own.filter { held -> shareable.none { it.text("id") == held.text("id") } }
    var chosen by remember { mutableStateOf(own.map { it.text("id") }) }
    val selected = selectedGuestProjects(projects, chosen)
    NessieSheet(session.adminText("settings.members.guests.changeProjectsFor",
        "name" to OrgPerson.name(session, guest)), isPresented = true, onClose = close,
        size = NessieSheetSize.Large) {
        ProjectChoices(session, projects, selected, session.adminText("settings.members.guests.projectsRequired")
            .takeIf { selected.isEmpty() }) { chosen = it }
        OrgProblem(session, action)
        OrgButton(session.adminText("settings.members.guests.saveProjects"), primary = true, loading = action.busy,
            enabled = selected.isNotEmpty()) {
            action.run("save", { session.orgMessage(it) }) {
                session.put("/api/v1/identity/team/guests/${segment(guest.text("userId"))}/projects" + team.query(),
                    orgBody("projectIds" to selected))
                done()
            }
        }
    }
}

/** Invites somebody from outside the team to chosen projects. */
@Composable
internal fun OrgInviteGuest(session: AdminSession, team: OrgTeamRef?, close: () -> Unit, done: (String) -> Unit) {
    val action = rememberOrgAction()
    val teamQuery = team?.query().orEmpty()
    var email by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf(emptyList<String>()) }
    var invalid by remember { mutableStateOf<String?>(null) }
    var unchosen by remember { mutableStateOf(false) }
    OrgNote(session.adminText("settings.members.guests.inviteHelp"))
    OrgField(session.adminText("settings.members.invite.email"), email, {
        email = it
        invalid = null
    }, required = true, help = session.adminText("settings.members.guests.seat"), error = invalid,
        keyboard = OrgEmailKeyboard)
    OrgField(session.adminText("settings.members.invite.nameOptional"), name, { name = it }, limit = 120)
    OrgLoaded(session, "/api/v1/identity/team/guests$teamQuery",
        session.adminText("settings.members.guests.loadFailed"), discardOnFailure = true) { answer, _ ->
        val projects = answer.obj("data").rows("shareableProjects")
        val selected = selectedGuestProjects(projects, chosen)
        ProjectChoices(session, projects, selected,
            session.adminText("settings.members.guests.projectsRequired").takeIf { unchosen && selected.isEmpty() }) {
            chosen = it
        }
        OrgSeatProblem(session, action, close)
        OrgButton(session.adminText("settings.members.invite.send"), primary = true, loading = action.busy,
            enabled = projects.isNotEmpty()) {
            val address = email.trim()
            invalid = orgEmailProblem(session, address)
            unchosen = selected.isEmpty()
            if (invalid == null && !unchosen) action.run("send", { session.orgMessage(it) }) {
                val body = orgBody("email" to address, "projectIds" to selected)
                if (name.isNotBlank()) body.put("name", name.trim())
                session.post("/api/v1/identity/team/guest-invitations$teamQuery", body)
                done(session.adminText("settings.members.guests.sentBody", "email" to address))
            }
        }
    }
}
