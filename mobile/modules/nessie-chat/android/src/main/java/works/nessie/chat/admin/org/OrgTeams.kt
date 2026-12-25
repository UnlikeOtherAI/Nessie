package works.nessie.chat

import androidx.compose.runtime.*
import java.util.UUID
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** The organisation's teams. Somebody who does not manage them sees the one they are in, for its phone numbers. */
@Composable
internal fun OrgTeams(session: AdminSession) = OrgScreen(session, session.adminText("operations.adminPages.teams")) {
    val manages = session.viewer.isOwnerOrAdmin
    var counts by remember { mutableStateOf(emptyMap<String, Int>()) }
    var creating by remember { mutableStateOf(false) }
    LaunchedEffect(session) {
        try {
            counts = buildMap {
                for (team in session.envelope("/api/v1/identity/teams?memberCounts=true").rows("data")) {
                    team.orgNumber("memberCount")?.let { put(team.text("id"), it.toInt()) }
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The list stands without its counts.
        }
    }
    OrgLoaded(session, "/api/v1/identity/teams",
        failure = session.adminText("operations.adminPages.teamsLoadFailed")) { answer, _ ->
        val teams = answer.rows("data").filter { manages || it.text("id") == session.viewer.teamId }
        if (teams.isEmpty()) NessieEmptyState(session.adminText("operations.adminPages.noTeams"),
            icon = NessieIconName.Team)
        else OrgPaged(session, teams) { rows ->
            NessieSection {
                for (team in rows) key(team.text("id")) {
                    val id = segment(team.text("id"))
                    OrgFaceRow(session, team.text("name"), listOf("/api/v1/identity/teams/$id/avatar"),
                        subtitle = teamDetail(session, team, counts[team.text("id")]),
                        shape = NessieAvatarShape.Tile) {
                        session.open("/admin/teams/" + id + if (manages) "" else "?tab=phoneNumbers")
                    }
                }
            }
        }
    }
    if (manages && session.viewer.isUoa) {
        OrgButton(session.adminText("shell.teams.createTeamTitle")) { creating = true }
        if (creating) NewTeam(session) { creating = false }
    }
}

private fun teamDetail(session: AdminSession, team: JSONObject, members: Int?): String? =
    if (team.optBoolean("organizationWide") && !team.optBoolean("externallyManaged")) {
        session.adminText("operations.adminPages.everyoneInOrganization")
    } else members?.let { OrgWords.adminPlural("operations.adminPages.memberCount", session, it) }

/** A new team of this organisation. It joins the team switcher once UnlikeOtherAI has made it. */
@Composable
private fun NewTeam(session: AdminSession, close: () -> Unit) {
    val action = rememberOrgAction()
    var name by remember { mutableStateOf("") }
    var invalid by remember { mutableStateOf(false) }
    // One per attempt, so a retry after a lost answer finds the team the first try made.
    val idempotencyKey = remember { UUID.randomUUID().toString() }
    NessieSheet(session.adminText("shell.teams.createTeamTitle"), isPresented = true,
        onClose = { if (!action.busy) close() }, subtitle = session.viewer.organizationName,
        confirm = NessieSheetAction(session.adminText("shell.teams.createTeam"), enabled = !action.busy,
            isLoading = action.busy, onClick = {
                val given = name.trim()
                invalid = given.isEmpty()
                if (!invalid) action.run("create", {
                    session.orgMessage(it, session.adminText("shell.teams.createFailed"))
                }) {
                    session.post("/api/v1/identity/teams/teams",
                        orgBody("name" to given, "idempotencyKey" to idempotencyKey))
                    session.refreshSession()
                    close()
                }
            })) {
        OrgField(session.adminText("shell.teams.name"), name, { name = it }, required = true,
            error = session.adminText("shell.teams.nameRequired").takeIf { invalid },
            placeholder = session.adminText("shell.teams.teamExample"))
        OrgProblem(session, action)
    }
}
