package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Pick an agent and where it is asked from, and see each step the runtime would take. */
@Composable
internal fun AccountCheckBlock(session: AdminSession, accountId: String) {
    var agentId by remember { mutableStateOf("") }
    var context by remember { mutableStateOf("direct") }
    var agents by remember { mutableStateOf(emptyList<JSONObject>()) }
    var rooms by remember { mutableStateOf(emptyList<JSONObject>()) }
    var result by remember { mutableStateOf<JSONObject?>(null) }
    var failed by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }

    LaunchedEffect(Unit) {
        agents = accountChoices(session, "/api/v1/agents")
        rooms = accountChoices(session, "/api/v1/messaging/channels")
            .filter { it.text("type") == "standard" && it.isNull("systemChannelType") }
    }
    LaunchedEffect(agentId, context, turn) {
        result = null
        failed = false
        if (agentId.isEmpty()) return@LaunchedEffect
        val path = "/api/v1/identity/accounts/${segment(accountId)}/access-check" +
            "?agentId=${adminQuery(agentId)}&context=${adminQuery(context)}"
        try {
            result = session.get(path)
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            failed = true
        }
    }

    AppsStack {
        val choose = session.adminText("settingsConnections.accountsPresentation.chooseAgent")
        val askedFrom = session.adminText("settingsConnections.accountsPresentation.askedFrom")
        NessiePageMargin {
            NessieFormField(session.adminText("settingsConnections.accountsPresentation.agent")) {
                NessieSelect(
                    choose, agentId, { agentId = it },
                    listOf(NessieOption("", choose)) + agents.map {
                        NessieOption(it.id, appsAgentName(session, it.text("name"), it.text("visibility")))
                    },
                )
            }
        }
        NessiePageMargin {
            NessieFormField(askedFrom) {
                NessieSelect(askedFrom, context, { context = it }, accountContexts(session, rooms))
            }
        }
        if (agentId.isNotEmpty()) {
            val answer = result
            if (failed) {
                NessieErrorState(
                    session.adminText("settingsConnections.accountsPresentation.checkFailed"),
                    layout = NessieStateLayout.Inline, onRetry = { turn++ },
                )
            } else if (answer != null) {
                AccountCheckSteps(session, answer)
            } else {
                NessieSpinner(label = session.adminText("settingsConnections.accountsPresentation.checking"))
            }
        }
    }
}

private suspend fun accountChoices(session: AdminSession, path: String): List<JSONObject> = try {
    session.envelope(path).rows("data")
} catch (error: CancellationException) {
    throw error
} catch (_: Exception) {
    emptyList()
}

private fun accountContexts(session: AdminSession, rooms: List<JSONObject>): List<NessieOption<String>> =
    listOf(NessieOption("direct", session.adminText("settingsConnections.accountsPresentation.direct"))) +
        rooms.map { room ->
            NessieOption(
                "channel:${room.id}",
                session.adminText(
                    "settingsConnections.accountsPresentation.inChannel", "name" to appsLabel(room),
                ),
            )
        } +
        NessieOption("unattended", session.adminText("settingsConnections.accountsPresentation.unattended"))

private fun accountOutcome(
    session: AdminSession, step: JSONObject, laterFailure: Boolean,
): Pair<String, NessieTone> {
    val outcome = step.text("outcome")
    if (outcome == "skip" && step.obj("reason").text("code") == "after_earlier_steps") {
        return session.adminText("settingsConnections.accountsPresentation.notChecked") to NessieTone.Neutral
    }
    if (outcome == "fail" && laterFailure) {
        return session.adminText("settingsConnections.accountsPresentation.alsoStops") to NessieTone.Danger
    }
    return when (outcome) {
        "fail" -> session.adminText("settingsConnections.accountsPresentation.outcomeFail") to NessieTone.Danger
        "pass" -> session.adminText("settingsConnections.accountsPresentation.outcomePass") to NessieTone.Success
        "skip" -> session.adminText("settingsConnections.accountsPresentation.outcomeSkip") to NessieTone.Neutral
        else -> session.adminText("settingsConnections.accountsPresentation.outcomeWarn") to NessieTone.Warning
    }
}

@Composable
private fun AccountCheckSteps(session: AdminSession, result: JSONObject) {
    val steps = result.rows("steps")
    val first = steps.indexOfFirst { it.text("outcome") == "fail" }
    NessiePageMargin { NessieNotice(result.text("summary")) }
    NessieSection(title = session.adminText("settingsConnections.accountsPresentation.accessSteps")) {
        steps.forEachIndexed { index, step ->
            key(index) {
                val (word, tone) = accountOutcome(session, step, first >= 0 && index > first)
                NessieListRow(
                    step.text("label"), subtitle = step.obj("reason").appsText("sentence"),
                    accessory = NessieRowAccessory.Pill(word, tone), titleLines = 3, subtitleLines = 8,
                )
                val remedy = step.obj("remedy")
                remedy.appsText("label")?.let { label ->
                    val href = remedy.appsText("href")
                    NessieListRow(
                        label, accessory = if (href == null) null else NessieRowAccessory.Chevron,
                        titleLines = 3, onClick = href?.let { target -> { session.open(target) } },
                    )
                }
            }
        }
    }
}

/** What stops working when the account goes. */
@Composable
internal fun AccountUsedInList(session: AdminSession, used: JSONObject) {
    val agents = used.rows("agents")
    val projects = used.rows("projects")
    val automations = used.rows("automations")
    val hidden = used.optInt("hiddenCount")
    AppsStack {
        NessieSectionHeader(session.adminText("settingsConnections.accountPage.usedIn"))
        AppsProse(session.adminText("settingsConnections.accountPage.usedInDescription"))
        if (agents.isEmpty() && projects.isEmpty() && automations.isEmpty() && hidden == 0) {
            AppsProse(session.adminText("settingsConnections.accountsPresentation.usedNone"))
        } else {
            NessieSection {
                agents.forEachIndexed { index, agent ->
                    key("agent", index) { AccountUsedByAgent(session, used, agent) }
                }
                projects.forEach { project ->
                    key("project", project.id) {
                        AccountUsedLink(
                            session, project.text("name"),
                            session.adminText("settingsConnections.accountsPresentation.projectBoards"),
                            "/projects/${segment(project.id)}/settings?section=boards",
                        )
                    }
                }
                automations.forEach { trigger ->
                    key("trigger", trigger.id) {
                        AccountUsedLink(
                            session, trigger.text("name"),
                            session.adminText("settingsConnections.accountsPresentation.automationMail"),
                            "/admin/automations/triggers/${segment(trigger.id)}",
                        )
                    }
                }
            }
        }
        if (hidden == 1) {
            AppsProse(session.adminText("settingsConnections.accountsPresentation.hiddenOne"))
        } else if (hidden > 1) {
            AppsProse(
                session.adminText("settingsConnections.accountsPresentation.hiddenMany", "count" to hidden),
            )
        }
    }
}

@Composable
private fun AccountUsedByAgent(session: AdminSession, used: JSONObject, agent: JSONObject) {
    val reason = when (agent.text("reason")) {
        "send" -> session.adminText("settingsConnections.accountsPresentation.usedAgentReasonSend")
        "browser" -> session.adminText("settingsConnections.accountsPresentation.usedAgentReasonBrowser")
        "model" -> session.adminText("settingsConnections.accountsPresentation.usedAgentReasonModel")
        else -> session.adminText("settingsConnections.accountsPresentation.usedAgentReasonAllowed")
    }
    val sites = used.rows("browsers").firstOrNull { it.text("agentId") == agent.id }
        ?.optInt("signedInSites") ?: 0
    val detail = if (sites > 0) {
        reason + session.adminText("settingsConnections.accountsPresentation.usedSites", "count" to sites)
    } else {
        reason
    }
    AccountUsedLink(session, agent.text("name"), detail, "/admin/agents/${segment(agent.id)}")
}

@Composable
private fun AccountUsedLink(session: AdminSession, title: String, detail: String, path: String) {
    NessieListRow(
        title, subtitle = detail, accessory = NessieRowAccessory.Chevron, subtitleLines = 4,
        onClick = { session.open(path) },
    )
}
