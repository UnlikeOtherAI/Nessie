package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** One paired program: what it may do, where, and the way to end it. */
@Composable
internal fun AdvancedProgram(session: AdminSession, id: String, personal: Boolean) {
    val actions = rememberAdvancedActions(session)
    var name by remember(id) { mutableStateOf("") }
    AdminScreen(
        session.page, name.ifEmpty { session.adminText("settings.pairedAgents.program") },
        onRefresh = { actions.refresh() },
    ) {
        NessieSection {
            NessieListRow(
                if (personal) session.adminText("settings.pairedAgents.userListTitle")
                else session.adminText("settings.pairedAgents.orgListTitle"),
                accessory = NessieRowAccessory.Chevron,
                onClick = {
                    session.open((if (session.route.isSettings) "/settings" else "/admin") + "/security?tab=programs")
                },
            )
        }
        if (personal) ProgramDetails(session, actions, id, "credentials", true) { name = it }
        else AdvancedOrganisationGate(session, actions.version) {
            ProgramDetails(session, actions, id, "org-credentials", false) { name = it }
        }
    }
}

/** What only somebody who administers the organisation may see. */
@Composable
internal fun AdvancedOrganisationGate(session: AdminSession, version: Any = 0, content: @Composable () -> Unit) {
    AdvancedRead(
        session, "administration", session.adminText("settings.organization.accessLoadFailed"), version = version,
        load = { session.advancedAdministration() },
    ) { status ->
        when (status) {
            "allowed" -> content()
            "unavailable" -> AdvancedNotice(
                session.adminText("settings.organization.accessCheckFailed"), tone = NessieTone.Warning,
            )
            else -> NessieEmptyState(session.adminText("settings.organization.adminOnlyPage"))
        }
    }
}

@Composable
private fun ProgramDetails(
    session: AdminSession, actions: AdvancedActions, id: String, list: String, personal: Boolean,
    onName: (String) -> Unit,
) {
    AdvancedRead(
        session, list + id, session.adminText("settings.pairedAgents.loadFailed"), version = actions.version,
        load = {
            val found = session.get(AdvancedProgramRules.BASE + list).rows("credentials").firstOrNull { it.id == id }
            onName(found?.text("label").orEmpty())
            found ?: JSONObject()
        },
    ) { program ->
        if (program.length() == 0) NessieEmptyState(session.adminText("settings.pairedAgents.notFound"))
        else {
            Permissions(session, program)
            if (personal) ProgramAccess(session, actions, program)
            Credential(session, program)
            AdvancedOutcome(actions)
            var confirming by remember { mutableStateOf(false) }
            if (AdvancedProgramRules.lifecycle(program) == "active") AdvancedButton(
                if (actions.busy == "revoke") session.adminText("settings.pairedAgents.revoking")
                else session.adminText("settings.pairedAgents.revoke"),
                destructive = true, loading = actions.busy == "revoke",
            ) { confirming = true }
            NessieConfirm(
                isPresented = confirming,
                title = session.adminText("settings.pairedAgents.revokeTitle", "name" to program.text("label")),
                confirmTitle = session.adminText("settings.pairedAgents.revoke"),
                cancelTitle = session.adminText("settings.common.cancel"),
                onConfirm = {
                    confirming = false
                    actions.run("revoke", session.adminText("settings.pairedAgents.revokeFailed"), exactly = true) {
                        session.post(AdvancedProgramRules.BASE + "credentials/" + segment(id) + "/revoke")
                        actions.refresh()
                    }
                },
                onDismiss = { confirming = false },
                message = session.adminText("settings.pairedAgents.revokeBody"), destructive = true,
            )
        }
    }
}

@Composable
private fun Permissions(session: AdminSession, program: JSONObject) {
    val rules = remember(session) { AdvancedProgramRules(session) }
    val owner = program.obj("user").text("displayName")
    val held = AdvancedProgramRules.held(program)
    NessieSection {
        NessieListRow(
            session.adminText("settings.pairedAgents.lifecycle." + AdvancedProgramRules.lifecycle(program)),
            subtitle = if (owner.isEmpty()) session.adminText("settings.pairedAgents.worksAsYou")
                else session.adminText("settings.pairedAgents.worksAs", "name" to owner),
        )
    }
    NessieSection(title = session.adminText("settings.pairedAgents.permissions")) {
        AdvancedProgramRules.SCOPES.forEach { scope ->
            key(scope) {
                NessieListRow(
                    rules.label(scope), subtitle = rules.detail(scope), titleLines = 3, subtitleLines = 8,
                    accessory = if (scope in held) NessieRowAccessory.Check
                        else NessieRowAccessory.Value(session.adminText("settings.pairedAgents.notGranted")),
                )
            }
        }
    }
}

@Composable
private fun Credential(session: AdminSession, program: JSONObject) {
    val copy = rememberAdvancedCopy(session)
    val rules = remember(session) { AdvancedProgramRules(session) }
    val teams = if (program.optBoolean("allTeams")) session.adminText("settings.pairedAgents.allTeams")
        else program.rows("teams").joinToString(", ") { it.text("name") }
    val revoked = program.text("revokedAt")
    NessieSection(title = session.adminText("settings.pairedAgents.credential")) {
        NessieValueRow(
            session.adminText("settings.pairedAgents.worksAsLabel"),
            program.obj("user").text("displayName").ifEmpty { session.adminText("settings.pairedAgents.you") },
        )
        if (teams.isNotEmpty()) NessieValueRow(session.adminText("settings.pairedAgents.teamsTitle"), teams)
        NessieValueRow(
            session.adminText("settings.pairedAgents.pairedOn"), copy.day(program.text("createdAt")),
        )
        NessieValueRow(
            if (revoked.isEmpty()) session.adminText("settings.pairedAgents.expires")
            else session.adminText("settings.pairedAgents.revoked"),
            copy.day(revoked.ifEmpty { program.text("expiresAt") }),
        )
        NessieValueRow(session.adminText("settings.pairedAgents.lastUsed"), rules.lastUsed(program))
    }
}

/** What a person's own program reaches from the team in use, and what may still be added there. */
private class AdvancedReach(session: AdminSession, program: JSONObject) {
    val teamId = session.viewer.teamId
    val held = AdvancedProgramRules.held(program)
    val active = teamId.isNotEmpty() && AdvancedProgramRules.lifecycle(program) == "active"
    val everywhere = program.optBoolean("allTeams")
    val home = teamId.isNotEmpty() && program.text("homeTeamId") == teamId
    val connected = program.rows("teams").any { it.id == teamId }
    val teams = active && program.text("resourceTeamId").isEmpty()
    val canAdd = teams && !connected
    val canExpand = teams && home && !everywhere
    val mail = held.any { it in AdvancedProgramRules.MAIL }
    val starts = active && (home || connected) && "coding_sessions_execute" in held
}

/** The teams a person's own program reaches, the mailboxes it reads there and the coding work it may start. */
@Composable
private fun ProgramAccess(session: AdminSession, actions: AdvancedActions, program: JSONObject) {
    val reach = AdvancedReach(session, program)
    val team = AdvancedTeam.currentName(session.viewer)
    val path = AdvancedProgramRules.BASE + "credentials/" + segment(program.id)
    var all by remember(program.id) { mutableStateOf(false) }
    var mailboxes by remember(program.id) { mutableStateOf(setOf<String>()) }
    val enableAll = reach.canExpand && all
    val chooseMail = reach.canAdd && reach.mail
    if (reach.teams) ReachChoice(session, program, reach, team, all) { all = it }
    if (chooseMail) AdvancedMailChoices(
        session, program.id, mailboxes, { mailboxes = it }, actions.busy != null, version = actions.version,
    )
    if (enableAll || reach.canAdd) AdvancedButton(
        when {
            reach.everywhere -> session.adminText("settings.pairedAgents.approveTeamSeparately", "team" to team)
            enableAll -> session.adminText("settings.pairedAgents.enableAllTeams")
            else -> session.adminText("settings.pairedAgents.addTeam", "team" to team)
        },
        variant = NessieButtonVariant.Primary, loading = actions.busy == "teams",
    ) {
        val body = JSONObject().put("mode", if (enableAll) "all" else "current").put("teamId", reach.teamId)
        if (chooseMail && mailboxes.isNotEmpty()) body.put("mailboxSelections", mailboxes.toList().advancedArray())
        actions.run("teams", session.adminText("settings.pairedAgents.decisionFailed"), recover = {
            if (advancedCode(it) != "MAILBOX_SELECTION_INVALID") null else {
                mailboxes = emptySet()
                actions.refresh()
                session.adminText("settings.pairedAgents.mail.chooseAgain")
            }
        }) {
            session.post("$path/teams", body)
            mailboxes = emptySet()
            all = false
            actions.refresh()
        }
    }
    if (reach.mail) ReadableMailboxes(session, actions, "$path/mailboxes", team, reach.active)
    if (reach.starts) LaunchGrants(session, "$path/t3-launch-grants")
}

@Composable
private fun ReachChoice(
    session: AdminSession, program: JSONObject, reach: AdvancedReach, team: String, all: Boolean,
    onAll: (Boolean) -> Unit,
) {
    val copy = rememberAdvancedCopy(session)
    val teams = program.rows("teams")
    val home = teams.firstOrNull { it.id == program.text("homeTeamId") }?.text("name").orEmpty()
    NessieSectionHeader(session.adminText("settings.pairedAgents.teamsTitle"))
    if (!reach.everywhere) AdvancedText(
        when {
            reach.home || home.isEmpty() -> session.adminText("settings.pairedAgents.manageTeams")
            reach.canAdd -> session.adminText(
                "settings.pairedAgents.manageTeamsOtherHome", "home" to home, "team" to team,
            )
            else -> session.adminText("settings.pairedAgents.manageTeamsConnectedHome", "home" to home)
        },
    )
    if (reach.canExpand) {
        NessieSection {
            NessieChoiceRow(
                teams.joinToString(", ") { it.text("name") }
                    .ifEmpty { session.adminText("settings.pairedAgents.singleTeam", "team" to team) },
                !all, { onAll(false) },
            )
            NessieChoiceRow(session.adminText("settings.pairedAgents.allTeams"), all, { onAll(true) })
        }
        val others = AdvancedTeam.others(session.viewer, teams.map { it.id })
        if (!all && others > 0) {
            AdvancedText(copy.adminCount("settings.pairedAgents.otherTeamsExcluded", others))
        }
    }
    if (reach.everywhere || reach.canExpand && all) {
        AdvancedNotice(session.adminText("settings.pairedAgents.allTeamsWarning"), tone = NessieTone.Warning)
    }
}

@Composable
private fun ReadableMailboxes(
    session: AdminSession, actions: AdvancedActions, path: String, team: String, active: Boolean,
) {
    val rules = remember(session) { AdvancedProgramRules(session) }
    NessieSectionHeader(session.adminText("settings.pairedAgents.mail.credentialTitle", "team" to team))
    if (active) AdvancedRead(
        session, path, session.adminText("settings.pairedAgents.mail.loadFailed"), version = actions.version,
        load = { session.envelope(path).rows("data") },
    ) { boxes ->
        if (boxes.isEmpty()) {
            AdvancedText(session.adminText("settings.pairedAgents.mail.credentialNone", "team" to team))
        } else NessieSection {
            boxes.forEach { box ->
                key(box.text("accountId")) { NessieListRow(box.text("label"), subtitle = rules.mailbox(box)) }
            }
        }
    } else AdvancedText(session.adminText("settings.pairedAgents.mail.credentialEnded"))
    val retention = session.adminText("settings.pairedAgents.mail.retention")
    AdvancedText(
        if (active) session.adminText("settings.pairedAgents.mail.credentialChange") + " " + retention
        else retention,
    )
}

/** The T3 environments a program may start coding work in, each with the agent whose permissions it uses. */
@Composable
private fun LaunchGrants(session: AdminSession, path: String) {
    val actions = rememberAdvancedActions(session)
    val failure = session.adminText("settings.pairedAgents.t3Launch.failed")
    NessieSectionHeader(session.adminText("settings.pairedAgents.t3Launch.title"))
    AdvancedText(session.adminText("settings.pairedAgents.t3Launch.description"))
    AdvancedRead(
        session, path, failure, version = actions.version, load = { session.get(path) },
    ) { choices ->
        val environments = choices.rows("environments")
        val sponsors = choices.rows("sponsors")
        val unavailable = session.adminText("settings.pairedAgents.t3Launch.unavailable")
        choices.rows("grants").forEach { grant ->
            key(grant.id) {
                NessieSection {
                    NessieListRow(
                        environments.firstOrNull { it.text("environmentId") == grant.text("environmentId") }
                            ?.text("label") ?: unavailable,
                        subtitle = sponsors.firstOrNull { it.id == grant.text("agentId") }?.text("name")
                            ?: unavailable,
                    )
                    NessieListRow(
                        session.adminText("settings.pairedAgents.t3Launch.revoke"), destructive = true,
                        onClick = {
                            actions.run("revoke", failure) {
                                session.delete(path + "/" + segment(grant.id), JSONObject())
                                actions.refresh()
                            }
                        },
                    )
                }
            }
        }
        if (environments.isEmpty() || sponsors.isEmpty()) {
            AdvancedText(session.adminText("settings.pairedAgents.t3Launch.empty"))
        } else LaunchApproval(session, environments, sponsors, actions.busy != null) { body ->
            actions.run("approve", failure) {
                session.post(path, body)
                actions.refresh()
            }
        }
    }
    AdvancedOutcome(actions)
}

@Composable
private fun LaunchApproval(
    session: AdminSession, environments: List<JSONObject>, sponsors: List<JSONObject>, busy: Boolean,
    approve: (JSONObject) -> Unit,
) {
    var route by remember { mutableStateOf("") }
    var sponsor by remember { mutableStateOf("") }
    val environment = environments.firstOrNull { it.text("routeKey") == route }
    AdvancedChoice(
        session.adminText("settings.pairedAgents.t3Launch.environment"), route, { route = it },
        listOf(NessieOption("", session.adminText("settings.pairedAgents.t3Launch.chooseEnvironment"))) +
            environments.map { NessieOption(it.text("routeKey"), it.text("label")) },
    )
    AdvancedChoice(
        session.adminText("settings.pairedAgents.t3Launch.sponsor"), sponsor, { sponsor = it },
        listOf(NessieOption("", session.adminText("settings.pairedAgents.t3Launch.chooseSponsor"))) +
            sponsors.map { NessieOption(it.id, it.text("name")) },
    )
    AdvancedButton(
        session.adminText("settings.pairedAgents.t3Launch.approve"), loading = busy,
        enabled = environment != null && sponsors.any { it.id == sponsor },
    ) {
        if (environment != null) approve(
            JSONObject().put("routeKey", route).put("environmentId", environment.text("environmentId"))
                .put("agentId", sponsor).put("teamId", session.viewer.teamId),
        )
    }
}
