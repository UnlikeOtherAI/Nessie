package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Whether an agent that answers from a person's own computer can be reached, with the way to repair it. Nothing
 * is said for an agent on the organisation's models.
 */
@Composable
internal fun ConversationAgentAvailability(
    session: PageSession,
    agent: JSONObject,
    privateRoom: Boolean,
    /** The reader's own private conversation with the agent, where their plan's use is named. */
    ownsRoom: Boolean = false,
) {
    val local = agent.text("provider") in setOf("local/ollama", "executor/chatgpt") ||
        agent.text("localInferenceBindingId").isNotEmpty()
    val systemManaged = agent.optBoolean("systemManaged")
    if (agent.id.isEmpty() || !local && !(systemManaged && privateRoom)) return
    var tick by remember(agent.id) { mutableIntStateOf(0) }
    val presented = LocalPagePresented.current
    LaunchedEffect(agent.id, presented) {
        while (presented) {
            delay(30_000)
            tick++
        }
    }
    val read = readPage(agent.id, tick) { session.get("/api/v1/agents/${segment(agent.id)}/availability") }
    val value = read.value ?: return
    if (ownsRoom && value.obj("inference").text("provider") == "executor/chatgpt") {
        ConversationPlanUsage(session, value.obj("inference"))
    }
    val label = agentAvailabilityLabel(session.copy, value) ?: return
    NessieText(label, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
    val canRepair = systemManaged || agent.text("ownerUserId") == session.route.user
    if (canRepair && value.text("availability") != "online" && value.text("reason") != "not_shared") {
        NessieLink(session.copy("availability.repair"), onClick = {
            session.open("/admin/agents/${segment(agent.id)}")
        })
    }
}

@Composable
private fun ConversationPlanUsage(session: PageSession, source: JSONObject) {
    val web = LocalUriHandler.current
    NessieText(session.copy("planUsage.using"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
    NessieLink(session.copy("planUsage.manage"), onClick = { web.openUri("https://chatgpt.com/settings/usage") })
    val computer = source.text("executorId")
    if (computer.isNotEmpty()) {
        NessieLink(source.text("computerLabel"), onClick = { session.open("/admin/computers/${segment(computer)}") })
    }
}
