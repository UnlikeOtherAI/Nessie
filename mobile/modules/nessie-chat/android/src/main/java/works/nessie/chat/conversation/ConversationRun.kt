package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** A run that is working: who, the last things it did, the cards it is preparing, and its controls. */
@Composable
internal fun ConversationRun(
    session: PageSession,
    channel: JSONObject,
    data: JSONObject,
    agents: List<JSONObject>,
    actions: PageActions,
    onThoughts: () -> Unit,
) {
    val copy = session.copy
    val agent = agents.firstOrNull { it.id == data.text("agentId") }
    val name = agent?.conversationLabel()?.ifEmpty { null } ?: copy("Assistant")
    val id = data.text("runId")
    val base = "/api/v1/agents/runs/${segment(id)}"
    var steering by remember(id) { mutableStateOf(false) }
    var input by remember(id) { mutableStateOf("") }
    // Both controls are cooperative: the pressed one is said until the run goes, and a refusal gives it back.
    var pressed by remember(id) { mutableStateOf("") }
    var refused by remember(id) { mutableStateOf("") }
    val controls = rememberActions()
    fun press(control: String, path: String) {
        pressed = control
        refused = ""
        controls.submit(id, copy("Try again")) {
            try {
                session.post("$base/$path", JSONObject())
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                pressed = ""
                refused = control
            }
        }
    }
    val canSteer = data.text("steeringRequesterUserId") == session.route.user
    NessieMessageRow(name, "", { TranscriptAvatar(session, name, agent, true, "") },
        side = transcriptSide(channel, isMine = false), menu = if (!canSteer) emptyList() else listOf(listOf(
            NessieMenuItem(copy("conversation.steer"), onClick = { steering = true }),
        )),
        trailing = {
            when (pressed) {
                "stop" -> NessieText(
                    copy("Stopping…"), role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
                "pause" -> NessieText(
                    copy("run.pausing"), role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
                else -> {
                    NessieIconButton(NessieIconName.Pause, copy("run.pauseNamed", name), { press("pause", "pause") })
                    NessieIconButton(NessieIconName.Stop, copy("run.stopNamed", name), { press("stop", "cancel") })
                }
            }
        }) {
        val thoughts = Thinking.ticker(copy, data.rows("entries"), limit = 3)
        if (thoughts.isEmpty()) NessieText(copy("Thinking…"), color = NessieColorRole.InkMuted)
        else thoughts.forEach {
            NessieText(it, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted, maxLines = 2)
        }
        if (refused.isNotEmpty()) NessieErrorState(
            copy(if (refused == "stop") "run.stopFailed" else "run.pauseFailed"), layout = NessieStateLayout.Inline)
        data.rows("cardPreviews").forEach { event ->
            val preview = event.obj("preview")
            val phase = preview.text("phase")
            if (phase != "closed") NessieCard {
                val title = preview.text("title").takeIf { phase == "display" && it.isNotEmpty() }
                NessieCardHeader(title ?: copy("Preparing a card…"))
                CardText(preview.text("detail"), NessieTextRole.Footnote, NessieColorRole.InkMuted)
            }
        }
        NessieLink(copy("Thought process"), onClick = onThoughts)
    }
    NessieSheet(copy("conversation.steer"), steering, { steering = false },
        confirm = NessieSheetAction(copy("Send"), enabled = input.isNotBlank(), isLoading = actions.busy != null) {
            actions.submit(id, copy("Try again")) {
                session.post("$base/steer",
                    JSONObject().put("content", input.trim()).put("id", java.util.UUID.randomUUID().toString()))
                steering = false
            }
        }) { NessieTextField(input, { input = it }, copy("Message")) }
}

/** What had answered when a message was sent. Only authorship and who reacted; never what was written. */
internal data class LivenessSignature(val foreign: String, val reactions: Int, val working: Int)

internal fun livenessSignature(rows: List<JSONObject>, me: String): LivenessSignature {
    val marks = rows.flatMap { it.rows("reactions") }.filter { it.text("agentId").isNotEmpty() }
    val working = marks.count { it.text("emoji") == "👀" }
    return LivenessSignature(
        rows.lastOrNull { it.text("userId") != me }?.id.orEmpty(), marks.size - working, working)
}

/**
 * The quiet line between sending a message and the first sign that an agent took it: a run, a message from
 * someone else, an agent's reaction, or a minute without one and no 👀.
 */
@Composable
internal fun ConversationAwaitingReply(session: PageSession, state: ConversationTranscriptState, running: Boolean) {
    val baseline = state.awaiting ?: return
    val current = livenessSignature(state.rows, session.route.user)
    val visible = !running && current.foreign == baseline.foreign && current.reactions == baseline.reactions
    LaunchedEffect(baseline, current.working) {
        if (current.working > baseline.working) return@LaunchedEffect
        delay(60_000)
        state.awaiting = null
    }
    if (!visible) {
        SideEffect { state.awaiting = null }
        return
    }
    NessieSpinner(label = session.copy("Waiting for a reply"))
}
