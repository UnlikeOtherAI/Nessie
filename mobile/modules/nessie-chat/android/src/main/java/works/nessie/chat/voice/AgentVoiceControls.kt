package works.nessie.chat

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun rememberAgentVoiceAction(
    session: PageSession, route: ConversationRoute, agent: JSONObject?, actions: PageActions,
): NessieMenuItem? {
    val t = session.copy
    val context = LocalContext.current.applicationContext
    val current by AgentCalls.current.collectAsState()
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (agent != null && session.active()) {
            val failed = if (granted) t("Voice calls could not be started right now.")
                else t("No audio was captured. Check microphone permission and try again.")
            actions.submit("agent-call", failed) {
                check(granted)
                val api = session.provisionCall(context, agent.id, route.thread)
                if (!session.active()) return@submit
                val call = AgentCall(session.route.generation, agent.conversationLabel(), t, api)
                // Retirement can race the final publication of a provisioned call.
                if (AgentCalls.start(context, call) && !session.active()) call.stop()
            }
        }
    }
    if (agent == null || agent.id.isBlank() || route.thread.isBlank()) return null
    return NessieMenuItem(t("conversation.voiceCall"), NessieIconName.Phone,
        enabled = current == null && actions.busy == null) { permission.launch(Manifest.permission.RECORD_AUDIO) }
}

@Composable
internal fun AgentVoiceBanner(session: PageSession) {
    val t = session.copy
    val failure by AgentCalls.failure.collectAsState()
    val current by AgentCalls.current.collectAsState()
    if (failure == session.route.generation) {
        NessieErrorState(t("Voice calls could not be started right now."), layout = NessieStateLayout.Inline)
        NessieButton(t("Close"), { AgentCalls.failure.compareAndSet(session.route.generation, null) })
    }
    val call = current?.takeIf { it.generation == session.route.generation } ?: return
    val state by call.state.collectAsState()
    val status = when {
        state.ending -> "Ending call…"
        state.held -> "Call on hold"
        state.live -> "Call in progress"
        else -> "Connecting…"
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = NessieSpace.s12), verticalAlignment = Alignment.CenterVertically) {
        NessieListRow(call.name.ifBlank { t("Voice call") }, modifier = Modifier.weight(1f), subtitle = t(status))
        NessieButton(if (state.muted) t("Unmute") else t("Mute"), call::mute, enabled = !state.ending)
        NessieButton(t("End call"), call::stop, destructive = true, enabled = !state.ending)
    }
    if (state.caption.isNotBlank()) NessieText(state.caption, Modifier.padding(horizontal = NessieSpace.s16), maxLines = 2)
}
