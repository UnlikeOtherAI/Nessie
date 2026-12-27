package works.nessie.chat

import android.Manifest
import android.content.Context
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun rememberAgentVoiceAction(
    session: PageSession, route: ConversationRoute, agent: JSONObject?, actions: PageActions,
    /** The Personal Assistant's own conversation; any other agent takes a voice call. */
    yourAssistant: Boolean,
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
                session.startAgentCall(context, AgentCallTarget(agent.id, agent.conversationLabel(), route.thread))
            }
        }
    }
    if (agent == null || agent.id.isBlank() || route.thread.isBlank()) return null
    // The web and iPhone header's two names (`header.callAssistant`, `header.voiceCall`).
    return NessieMenuItem(t(if (yourAssistant) "Call your assistant" else "conversation.voiceCall"), NessieIconName.Phone,
        enabled = current == null && actions.busy == null) { permission.launch(Manifest.permission.RECORD_AUDIO) }
}

private suspend fun PageSession.startAgentCall(context: Context, target: AgentCallTarget) {
    val api = try {
        provisionCall(context, target.agent, target.thread)
    } catch (failure: PageFailure) {
        // A refusal Nessie names is said where a failed call is said; anything else is the action's failure.
        val refusal = voiceRefusalText(failure) ?: throw failure
        AgentCalls.failure.value = AgentCallFailure(route.generation, refusal, target)
        return
    }
    if (!active()) return
    val call = AgentCall(route.generation, target.name, copy, api)
    call.target = target
    // Retirement can race the final publication of a provisioned call.
    if (AgentCalls.start(context, call) && !active()) call.stop()
}

@Composable
internal fun AgentVoiceBanner(session: PageSession) {
    val t = session.copy
    val context = LocalContext.current.applicationContext
    val actions = rememberActions()
    val failure by AgentCalls.failure.collectAsState()
    val current by AgentCalls.current.collectAsState()
    failure?.takeIf { it.generation == session.route.generation }?.let { failed ->
        NessieErrorState(t(failed.message), layout = NessieStateLayout.Inline)
        actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
        NessieButtonRow(Modifier.padding(horizontal = NessieSpace.s12)) {
            failed.target?.let { target ->
                NessieButton(t("Try again"), {
                    actions.submit("agent-call", t("The call could not be started. Please try again.")) {
                        session.startAgentCall(context, target)
                    }
                }, isLoading = actions.busy != null)
            }
            NessieButton(t("Close"), { AgentCalls.failure.compareAndSet(failed, null) })
        }
    }
    val call = current?.takeIf { it.generation == session.route.generation } ?: return
    val state by call.state.collectAsState()
    val status = when {
        state.ending -> "Ending call…"
        state.held -> "Call on hold"
        state.live -> "Call in progress"
        else -> "Connecting…"
    }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(call.id) {
        while (true) {
            delay(1000)
            now = System.currentTimeMillis()
        }
    }
    val elapsed = state.startedAt?.let {
        val seconds = ((now - it) / 1000).coerceAtLeast(0)
        " · %d:%02d".format(java.util.Locale.ROOT, seconds / 60, seconds % 60)
    }.orEmpty()
    val rowModifier = Modifier.fillMaxWidth().padding(horizontal = NessieSpace.s12)
    Row(rowModifier, verticalAlignment = Alignment.CenterVertically) {
        NessieListRow(call.name.ifBlank { t("Voice call") }, modifier = Modifier.weight(1f),
            subtitle = t(status) + elapsed)
        NessieButton(if (state.muted) t("Unmute") else t("Mute"), call::mute, enabled = !state.ending)
        NessieButton(t("End call"), call::stop, destructive = true, enabled = !state.ending)
    }
    CallTranscriptList(t, call.name, state)
}

/** Both sides of the call as they are said, and the notice that the words are kept. */
@Composable
private fun CallTranscriptList(t: PageCopy, agent: String, state: AgentAudioState) {
    val scroll = rememberScrollState()
    LaunchedEffect(state.lines, scroll.maxValue) { scroll.scrollTo(scroll.maxValue) }
    val side = Modifier.fillMaxWidth().padding(horizontal = NessieSpace.s16)
    NessieText(t("Audio streams directly to the voice provider and is not stored by Nessie. " +
        "A text transcript is saved in this conversation."), side,
        role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
    Column(side.heightIn(max = 180.dp).verticalScroll(scroll).semantics { contentDescription = t("Call transcript") }) {
        if (state.lines.isEmpty()) NessieText(
            t(if (state.live) "Say something to get started." else "Setting up the line…"),
            role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
        state.lines.forEach { line ->
            NessieText(if (line.mine) t("You") else agent.ifBlank { t("Agent") },
                role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
            NessieText(line.text, role = NessieTextRole.Footnote, selectable = true)
        }
    }
}
