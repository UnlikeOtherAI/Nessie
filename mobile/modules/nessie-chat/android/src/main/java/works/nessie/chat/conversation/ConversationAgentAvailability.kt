package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

internal data class AgentAvailability(val agent: String, val value: JSONObject, val label: String) {
    val presence = when (agentAvailabilityState(value)) {
        "online" -> NessiePresence.Online
        "offline" -> NessiePresence.Unavailable
        else -> NessiePresence.Offline
    }
}

internal val LocalAgentAvailability = compositionLocalOf<AgentAvailability?> { null }

/** One poll for the room, shared by every matching portrait. */
@Composable
internal fun rememberAgentAvailability(
    session: PageSession, agent: JSONObject, privateRoom: Boolean,
): AgentAvailability? {
    val local = agent.text("provider") in setOf("local/ollama", "executor/chatgpt") ||
        agent.text("localInferenceBindingId").isNotEmpty()
    val systemManaged = agent.optBoolean("systemManaged")
    if (agent.id.isEmpty() || !local && !(systemManaged && privateRoom)) return null
    var tick by remember(agent.id) { mutableIntStateOf(0) }
    val presented = LocalPagePresented.current
    LaunchedEffect(agent.id, presented) {
        while (presented) {
            delay(30_000)
            tick++
        }
    }
    val read = readPage(agent.id, tick) { session.get("/api/v1/agents/${segment(agent.id)}/availability") }
    val value = read.value?.takeUnless { read.failed } ?: JSONObject()
    val expiry = value.text("validUntil")
    var expired by remember(expiry) { mutableStateOf(false) }
    LaunchedEffect(expiry) {
        val until = parseTime(expiry)?.time ?: return@LaunchedEffect
        delay((until - System.currentTimeMillis()).coerceAtLeast(0L))
        expired = true
    }
    if (value.text("reason") == "unconfigured" && value.optJSONObject("inference") == null) return null
    val label = agentAvailabilityLabel(session.copy, value) ?: if (local) {
        session.copy(if (agent.text("provider") == "executor/chatgpt") "ChatGPT availability unknown"
            else "Local model availability unknown")
    } else return null
    return remember(agent.id, value, label, expired) { AgentAvailability(agent.id, value, label) }
}

@Composable
internal fun ConversationAgentAvailability(session: PageSession, agent: JSONObject, privateRoom: Boolean) {
    val status = rememberAgentAvailability(session, agent, privateRoom) ?: return
    val value = status.value
    NessieText(status.label, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
    val canRepair = value.has("availability") && (agent.optBoolean("systemManaged") || agent.text("ownerUserId") == session.route.user)
    if (LocalAgentPagesAllowed.current && canRepair && value.text("availability") != "online" && value.text("reason") != "not_shared") {
        NessieLink(session.copy("availability.repair"), onClick = {
            session.open("/admin/agents/${segment(agent.id)}")
        })
    }
}

@Composable
internal fun ConversationPlanUsage(session: PageSession, source: JSONObject) {
    val web = LocalUriHandler.current
    NessieText(session.copy("planUsage.using"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
    NessieLink(session.copy("planUsage.manage"), onClick = { web.openUri("https://chatgpt.com/settings/usage") })
    val computer = source.text("executorId")
    if (computer.isNotEmpty()) {
        NessieLink(source.text("computerLabel"), onClick = { session.open("/admin/computers/${segment(computer)}") })
    }
}
