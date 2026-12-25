package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Whether an agent may open a cloud browser, and the browser it keeps. */
@Composable
internal fun AdminAgentBrowser(session: AdminSession, agent: AdminAgentRecord, reload: () -> Unit) {
    val actions = rememberAdminAgentActions(session)
    val enabled = agent.value.optBoolean("browserEnabled")
    val admin = session.viewer.isOwnerOrAdmin
    val refused = session.adminText("browserCloud.grant.error")
    NessieSection {
        NessieSwitchRow(
            session.adminText("browserCloud.grant.label"), enabled,
            { next ->
                actions.run("grant", refused) {
                    val tools = session.envelope("/api/v1/integrations/mcp/tools").rows("data")
                    val entry = tools.firstOrNull { it.optBoolean("builtin") && it.text("toolId") == "browser_open" }
                        ?: error(refused)
                    val target = "/policy-targets/" + segment(agent.id)
                    session.patch(
                        "/api/v1/integrations/mcp/tools/" + segment(entry.id) + target, agentBody("enabled" to next),
                    )
                    reload()
                }
            },
            detail = if (admin) session.adminText("browserCloud.grant.description") else null,
            icon = NessieIconName.Globe, isBusy = actions.busy == "grant",
            lockedReason = if (admin) null else session.adminText("browserCloud.grant.descriptionReader"),
        )
    }
    AdminAgentProblem(actions)
    if (enabled && !agent.builtIn) {
        AdminAgentLoad(
            session, "/api/v1/executors/agents/" + segment(agent.id) + "/browser", actions.version,
            failure = session.adminText("browserCloud.agent.loadFailed"),
        ) { answer ->
            AdminAgentStack {
                val row = answer.obj("data").optJSONObject("browser")
                if (row == null) NoBrowser(session, agent) else BrowserFacts(session, agent, row, actions)
            }
        }
    }
}

@Composable
private fun NoBrowser(session: AdminSession, agent: AdminAgentRecord) {
    AdminAgentNote(
        if (agent.isPrivate) session.adminText("browserCloud.agent.emptyPersonal")
        else session.adminText("browserCloud.agent.emptyTeam"),
    )
    if (agent.home.isNotEmpty()) NessieSection {
        NessieListRow(
            session.adminText("agents.privateHome.open"),
            subtitle = session.adminText("browserCloud.agent.importLink"),
            leading = NessieRowLeading.Icon(NessieIconName.Home), accessory = NessieRowAccessory.Chevron,
            onClick = { session.open("/channels/" + segment(agent.home)) },
        )
    }
}

@Composable
private fun BrowserFacts(
    session: AdminSession, agent: AdminAgentRecord, row: JSONObject, actions: AdminAgentActions,
) {
    var resetting by remember { mutableStateOf(false) }
    val team = row.text("kind") == "team"
    val inUse = row.optBoolean("inUse")
    val account = when (row.text("connectionScope")) {
        "platform" -> session.adminText("browserCloud.agent.platformAccount")
        "organization" -> session.adminText("browserCloud.agent.companyAccount")
        else -> session.adminText("browserCloud.agent.personalAccount")
    }
    val used = session.agentWords.date(row.text("lastUsedAt"))
    val last = if (used.isEmpty()) session.adminText("browserCloud.agent.neverUsed")
    else session.adminText("browserCloud.agent.lastUsed", "date" to used)
    NessieSection {
        NessieListRow(
            if (team) session.adminText("browserCloud.agent.teamBrowser")
            else session.adminText("browserCloud.agent.personalBrowser"),
            subtitle = account + "\n" + last, titleLines = 6, subtitleLines = 4,
            accessory = if (inUse) {
                NessieRowAccessory.Pill(session.adminText("browserCloud.agent.openNow"), NessieTone.Success)
            } else null,
        )
    }
    BrowserLogins(session, row, team)
    val reset = session.adminText("browserCloud.agent.signOutReset")
    AdminAgentButton(reset, destructive = true, busy = actions.busy == "reset", enabled = !inUse) { resetting = true }
    AdminAgentLine(
        if (inUse) session.adminText("browserCloud.agent.closeBeforeReset")
        else session.adminText("browserCloud.agent.resetDescription"),
        role = NessieTextRole.Footnote,
    )
    NessieConfirm(
        isPresented = resetting,
        title = if (team) session.adminText("browserCloud.agent.resetTitleTeam")
        else session.adminText("browserCloud.agent.resetTitle"),
        confirmTitle = reset, cancelTitle = session.adminText("common.cancel"),
        onConfirm = {
            resetting = false
            actions.run("reset", session.adminText("browserCloud.agent.resetError")) {
                session.post("/api/v1/executors/agents/" + segment(agent.id) + "/browser/reset")
                actions.refresh()
            }
        },
        onDismiss = { resetting = false },
        message = if (team) session.adminText("browserCloud.agent.resetWarningTeam")
        else session.adminText("browserCloud.agent.resetWarning"),
    )
}

@Composable
private fun BrowserLogins(session: AdminSession, row: JSONObject, team: Boolean) {
    val rows = row.rows("logins")
    when {
        row.text("loginStatus") == "legacy_team_human" -> AdminAgentNote(
            session.adminText("browserCloud.agent.privateLegacyBody"),
            title = session.adminText("browserCloud.agent.privateLegacyTitle"), tone = NessieTone.Danger,
        )
        rows.isEmpty() -> AdminAgentNote(
            if (team) session.adminText("browserCloud.agent.signedOutTeam")
            else session.adminText("browserCloud.agent.signedOut"),
        )
        else -> NessieSection(title = session.adminText("browserCloud.agent.signedInTo")) {
            for (login in rows) key(login.id) {
                val who = login.text("signedInByName").ifEmpty { session.adminText("browserCloud.agent.someone") }
                NessieListRow(
                    login.text("serviceHint"),
                    subtitle = agentJoined(who, session.agentWords.date(login.text("createdAt"))),
                )
            }
        }
    }
}

/** Every step an agent takes to one of the reader's accounts, and what stops it. */
@Composable
internal fun AdminAgentCheck(session: AdminSession, agentId: String) {
    var account by remember { mutableStateOf<String?>(null) }
    var place by remember { mutableStateOf("direct") }
    AdminAgentLine(session.adminText("settingsConnections.accountsPresentation.checkDescription"))
    AdminAgentLoad(session, "/api/v1/identity/accounts?scope=me") { answer ->
        val usable = answer.obj("data").rows("accounts").filter { it.obj("agents").text("rule") != "not_used" }
        AdminAgentField(session.adminText("settingsConnections.accountsPresentation.account")) {
            NessieSelect(
                session.adminText("settingsConnections.accountsPresentation.chooseAccount"), account, { account = it },
                usable.map { NessieOption(it.id, it.text("label"), it.text("serviceName")) },
            )
        }
    }
    AdminAgentLoad(session, "/api/v1/messaging/channels") { answer ->
        val asked = session.adminText("settingsConnections.accountsPresentation.askedFrom")
        AdminAgentField(asked) { NessieSelect(asked, place, { place = it }, places(session, answer.rows("data"))) }
    }
    val chosen = account
    if (chosen != null) CheckResult(session, chosen, agentId, place)
}

private fun places(session: AdminSession, channels: List<JSONObject>): List<NessieOption<String>> = buildList {
    add(NessieOption("direct", session.adminText("settingsConnections.accountsPresentation.direct")))
    for (room in channels) {
        if (room.text("type") != "standard" || room.text("systemChannelType").isNotEmpty()) continue
        val name = "name" to room.text("label")
        add(NessieOption(
            "channel:" + room.id, session.adminText("settingsConnections.accountsPresentation.inChannel", name),
        ))
    }
    add(NessieOption("unattended", session.adminText("settingsConnections.accountsPresentation.unattended")))
}

@Composable
private fun CheckResult(session: AdminSession, account: String, agentId: String, place: String) {
    val path = "/api/v1/identity/accounts/" + segment(account) + "/access-check"
    AdminAgentLoad(
        session, AdminAgentPath.query(path, "agentId" to agentId, "context" to place),
        failure = session.adminText("settingsConnections.accountsPresentation.checkFailed"),
    ) { answer ->
        val steps = answer.obj("data").rows("steps")
        val first = steps.indexOfFirst { it.text("outcome") == "fail" }
        AdminAgentStack {
            AdminAgentNote(answer.obj("data").text("summary"))
            NessieSection(title = session.adminText("settingsConnections.accountsPresentation.accessSteps")) {
                steps.forEachIndexed { index, step ->
                    key(index) {
                        val remedy = step.obj("remedy")
                        val address = remedy.text("href")
                        NessieListRow(
                            step.text("label"),
                            subtitle = agentJoined(
                                step.obj("reason").text("sentence"), remedy.text("label"), separator = "\n",
                            ),
                            accessory = outcome(session, step, later = first in 0 until index), subtitleLines = 8,
                            onClick = if (address.isEmpty()) null else ({ session.open(address) }),
                        )
                    }
                }
            }
        }
    }
}

private fun outcome(session: AdminSession, step: JSONObject, later: Boolean): NessieRowAccessory.Pill =
    when (step.text("outcome")) {
        "pass" -> NessieRowAccessory.Pill(
            session.adminText("settingsConnections.accountsPresentation.outcomePass"), NessieTone.Success,
        )
        "warn" -> NessieRowAccessory.Pill(
            session.adminText("settingsConnections.accountsPresentation.outcomeWarn"), NessieTone.Warning,
        )
        "fail" -> NessieRowAccessory.Pill(
            if (later) session.adminText("settingsConnections.accountsPresentation.alsoStops")
            else session.adminText("settingsConnections.accountsPresentation.outcomeFail"),
            NessieTone.Danger,
        )
        else -> NessieRowAccessory.Pill(
            if (step.obj("reason").text("code") == "after_earlier_steps") {
                session.adminText("settingsConnections.accountsPresentation.notChecked")
            } else session.adminText("settingsConnections.accountsPresentation.outcomeSkip"),
        )
    }
