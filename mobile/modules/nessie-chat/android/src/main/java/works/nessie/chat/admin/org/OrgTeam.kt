package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** One team: its name, address, picture and calls; what it sets over the organisation; its phone numbers. */
@Composable
internal fun OrgTeam(session: AdminSession, teamId: String) {
    val manages = session.viewer.isOwnerOrAdmin
    val current = session.viewer.teamId == teamId
    var tab by remember(teamId) {
        val asked = session.query["tab"]
        mutableStateOf(when {
            !manages || asked == "phoneNumbers" -> "phoneNumbers"
            asked == "overrides" -> "overrides"
            else -> "general"
        })
    }
    OrgScreen(session, session.adminText("operations.adminPages.team")) {
        if (!manages && !current) NessieEmptyState(session.adminText("operations.adminPages.teamsRefusal"),
            icon = NessieIconName.Lock)
        else OrgLoaded(session, "/api/v1/identity/teams",
            failure = session.adminText("operations.adminPages.teamsLoadFailed")) { answer, reload ->
            val team = answer.rows("data").firstOrNull { it.text("id") == teamId }
            if (team == null) NessieEmptyState(session.adminText("operations.adminPages.teamUnavailable"),
                icon = NessieIconName.Team)
            else {
                NessiePageHeader(team.text("name"))
                if (manages) NessieTabStrip(tab, { tab = it }, listOf(
                    NessieTab("general", session.adminText("operations.adminPages.general")),
                    NessieTab("overrides", session.adminText("operations.adminPages.overrides")),
                    NessieTab("phoneNumbers", session.adminText("sms.phoneNumbers"))))
                TeamTab(session, tab, team, current, reload)
            }
        }
    }
}

@Composable
private fun TeamTab(session: AdminSession, tab: String, team: JSONObject, current: Boolean, reload: () -> Unit) {
    when (tab) {
        "general" -> OrgTeamGeneral(session, team, reload)
        "overrides" -> if (current) OrgTeamOverrides(session, team) else Elsewhere(session, team,
            session.adminText("settings.team.overrides.switchTeam", "team" to team.text("name")))
        else -> if (current) TeamNumbers(session, team.text("id"))
            else Elsewhere(session, team, session.adminText("sms.selectTeamFirst"))
    }
}

@Composable
private fun Elsewhere(session: AdminSession, team: JSONObject, message: String) = NessiePageMargin {
    NessieNotice(message) {
        NessieButton(session.adminText("shell.teams.switch"), { session.switchTeam(team.text("id")) },
            size = NessieButtonSize.Compact)
    }
}

/** The numbers the organisation gave this team, and who answers each. */
@Composable
private fun TeamNumbers(session: AdminSession, teamId: String) = OrgPhonesConfigured(session, team = true) {
    OrgLoaded(session, OrgPhones.BASE + "teams/" + segment(teamId), session.adminText("sms.loadFailed")) { answer, _ ->
        val numbers = answer.obj("data").rows("numbers").filter { it.text("teamId") == teamId }
        if (numbers.isEmpty()) NessieEmptyState(session.adminText("sms.noTeamNumbers"), icon = NessieIconName.Phone)
        else NessieSection(footer = session.adminText("sms.teamAssignmentExplanation")) {
            for (number in numbers) key(number.text("id")) {
                OrgNumberRow(session, number, OrgPhones.destination(session, number)) {
                    session.open("/admin/teams/${segment(teamId)}/phone-numbers/${segment(number.text("id"))}")
                }
            }
        }
    }
}
