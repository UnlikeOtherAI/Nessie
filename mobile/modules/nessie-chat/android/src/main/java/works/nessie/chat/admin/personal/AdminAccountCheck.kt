package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Pick an agent and where it is asked from, and see each step the runtime would take. */
@Composable
internal fun AdminAccountCheck(session: AdminSession, accountId: String) {
    var agentId by remember { mutableStateOf<String?>(null) }
    var context by remember { mutableStateOf("direct") }
    var choosingAgent by remember { mutableStateOf(false) }
    var choosingContext by remember { mutableStateOf(false) }
    val agentTitle = session.adminText("settingsConnections.accountsPresentation.agent")
    val fromTitle = session.adminText("settingsConnections.accountsPresentation.askedFrom")
    val choose = session.adminText("settingsConnections.accountsPresentation.chooseAgent")

    AdminPersonalLoad(
        session, "admin-check-choices", 0,
        load = {
            adminPersonalList(session, "/api/v1/agents") to
                adminPersonalList(session, "/api/v1/messaging/channels")
        },
        failure = session.adminText("settingsConnections.accountsPresentation.checkFailed"),
    ) { (agents, channels) ->
        val rooms = channels.filter {
            it.text("type") == "standard" && it.text("systemChannelType").isEmpty()
        }
        val contexts = listOf(
            NessieOption("direct", session.adminText("settingsConnections.accountsPresentation.direct")),
        ) + rooms.map {
            NessieOption(
                "channel:" + it.id,
                session.adminText(
                    "settingsConnections.accountsPresentation.inChannel", "name" to it.text("label")))
        } + NessieOption(
            "unattended", session.adminText("settingsConnections.accountsPresentation.unattended"))
        val chosen = agents.firstOrNull { it.id == agentId }?.let { adminAgentChoice(session, it) }
        NessieSection {
            NessieListRow(
                agentTitle, subtitle = chosen ?: choose, accessory = NessieRowAccessory.Chevron,
                onClick = { choosingAgent = true })
            NessieListRow(
                fromTitle, subtitle = contexts.firstOrNull { it.value == context }?.title,
                accessory = NessieRowAccessory.Chevron, onClick = { choosingContext = true })
        }
        NessieSelectSheet(
            agentTitle, choosingAgent, { choosingAgent = false },
            agents.map { NessieOption(it.id, adminAgentChoice(session, it)) }, choose, agentId,
        ) { agentId = it }
        NessieSelectSheet(
            fromTitle, choosingContext, { choosingContext = false }, contexts, fromTitle, context,
        ) { context = it }
    }
    val agent = agentId
    if (agent != null) {
        key(agent, context) { AdminAccountCheckResult(session, accountId, agent, context) }
    }
}

@Composable
private fun AdminAccountCheckResult(
    session: AdminSession, accountId: String, agentId: String, context: String,
) {
    AdminPersonalLoad(
        session, "admin-check-$accountId-$agentId-$context", 0,
        load = {
            session.get(
                ADMIN_ACCOUNTS_PATH + "/" + segment(accountId) + "/access-check?agentId=" +
                    adminQuery(agentId) + "&context=" + adminQuery(context))
        },
        failure = session.adminText("settingsConnections.accountsPresentation.checkFailed"),
    ) { data ->
        val steps = data.rows("steps")
        val first = steps.indexOfFirst { it.text("outcome") == "fail" }
        NessiePageMargin { NessieNotice(data.text("summary")) }
        steps.forEachIndexed { index, step ->
            key(index) {
                NessieSection {
                    NessieListRow(
                        step.text("label"), subtitle = step.obj("reason").text("sentence"),
                        accessory = NessieRowAccessory.Pill(
                            adminStepOutcome(session, step, first >= 0 && index > first), adminStepTone(step)),
                        titleLines = 3, subtitleLines = 8)
                    val remedy = step.optJSONObject("remedy")
                    if (remedy != null) {
                        val href = remedy.text("href")
                        NessieListRow(
                            remedy.text("label"),
                            accessory = if (href.isEmpty()) null else NessieRowAccessory.Chevron,
                            titleLines = 4, onClick = { if (href.isNotEmpty()) session.open(href) })
                    }
                }
            }
        }
    }
}

private fun adminStepTone(step: JSONObject): NessieTone = when (step.text("outcome")) {
    "pass" -> NessieTone.Success
    "warn" -> NessieTone.Warning
    "fail" -> NessieTone.Danger
    else -> NessieTone.Neutral
}

private fun adminStepOutcome(session: AdminSession, step: JSONObject, later: Boolean): String {
    val value = step.text("outcome")
    if (value == "skip" && step.obj("reason").text("code") == "after_earlier_steps") {
        return session.adminText("settingsConnections.accountsPresentation.notChecked")
    }
    if (value == "fail" && later) return session.adminText("settingsConnections.accountsPresentation.alsoStops")
    return when (value) {
        "fail" -> session.adminText("settingsConnections.accountsPresentation.outcomeFail")
        "pass" -> session.adminText("settingsConnections.accountsPresentation.outcomePass")
        "warn" -> session.adminText("settingsConnections.accountsPresentation.outcomeWarn")
        else -> session.adminText("settingsConnections.accountsPresentation.outcomeSkip")
    }
}
