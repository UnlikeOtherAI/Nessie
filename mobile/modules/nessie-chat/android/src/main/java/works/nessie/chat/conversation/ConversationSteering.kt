package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import java.util.UUID
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private const val STEER_LIMIT = 4000

/**
 * Who a message reaches while an agent works for this person (docs/standards/tech-and-run-budgets.md → "A message
 * reaches a working run"). Every rule is structural: which room, which exchange, whose run.
 */
internal data class SteeringReach(
    val agent: String,
    /** The run answering this exchange takes the message at its next step; otherwise after it finishes. */
    val nextStep: Boolean,
    /** The reply thread a run that answers elsewhere is in; empty for the main chat. */
    val runRoot: String = "",
)

/** [oneOnOne] is the agent of a room of this person and that agent only, else empty. */
internal fun steeringReach(
    runs: Collection<JSONObject>, root: String, oneOnOne: String, user: String,
): SteeringReach? {
    val mine = runs.filter { user.isNotEmpty() && it.text("steeringRequesterUserId") == user }
    if (root.isNotEmpty() || oneOnOne.isNotEmpty()) {
        mine.firstOrNull { it.text("rootMessageId") == root }
            ?.let { return SteeringReach(it.text("agentId"), nextStep = true) }
    }
    if (oneOnOne.isEmpty()) return null
    val elsewhere = mine.firstOrNull { it.text("agentId") == oneOnOne } ?: return null
    return SteeringReach(oneOnOne, nextStep = false, runRoot = elsewhere.text("rootMessageId"))
}

private fun agentName(session: PageSession, agents: List<JSONObject>, id: String) =
    agents.firstOrNull { it.id == id }?.conversationLabel()?.ifEmpty { null } ?: session.copy("Agent")

/** What typing here does while the agent works; the usual words while it answers in a thread. */
internal fun steeringPlaceholder(
    session: PageSession, route: ConversationRoute, agents: List<JSONObject>, reach: SteeringReach?,
): String {
    val copy = session.copy
    if (reach == null || !reach.nextStep && route.root.isEmpty() && reach.runRoot.isNotEmpty()) return copy("Message")
    val name = agentName(session, agents, reach.agent)
    return if (reach.nextStep) copy("Message %@ — it reads this at its next step", name)
    else copy("Message %@ — it will see this after it finishes", name)
}

/** The quiet line under this person's newest message while the working agent has not marked it with 👀. */
internal fun steeringLine(
    session: PageSession, agents: List<JSONObject>, reach: SteeringReach?, newest: JSONObject?,
): String? {
    if (reach == null || newest == null || newest.text("role") != "user" ||
        newest.text("userId") != session.route.user ||
        newest.rows("reactions").any { it.text("emoji") == "👀" && it.text("agentId") == reach.agent }
    ) return null
    val name = agentName(session, agents, reach.agent)
    return if (reach.nextStep) session.copy("%@ reads this at its next step", name)
    else session.copy("%@ will see this after it finishes", name)
}

/** Shown in the main chat while the run answers in a thread, with the way into it. */
@Composable
internal fun SteeringThreadRow(
    session: PageSession, route: ConversationRoute, agents: List<JSONObject>, reach: SteeringReach?,
) {
    if (reach == null || reach.nextStep || route.root.isNotEmpty() || reach.runRoot.isEmpty()) return
    val copy = session.copy
    NessieText(copy("%@ is answering in a thread", agentName(session, agents, reach.agent)),
        role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
    NessieLink(copy("Open thread"), onClick = {
        ConversationArrival.expect(reach.runRoot)
        session.open("${route.threadPath}/replies/${segment(reach.runRoot)}")
    })
}

/** Somebody who wrote to a run: a chat message it read, or a steer it has not read yet. */
@Composable
internal fun ThoughtPersonRow(
    session: PageSession, name: String, record: JSONObject?, isAgent: Boolean, userId: String, content: String,
    below: @Composable () -> Unit,
) {
    NessieMessageRow(name, "", { TranscriptAvatar(session, name, record, isAgent, userId) }) {
        NessieText(content.ifEmpty { session.copy("Reading new messages…") })
        below()
    }
}

private class SentSteer(val id: String, val content: String, val refused: Boolean = false)
private class UnreadSteer(val id: String, val content: String, val waiting: Boolean)

/**
 * The viewer's thought steers: those the run has not read, and the field that writes one. A steer is words for
 * this one run, kept in its thought process and never in the chat.
 */
@Composable
internal fun ThoughtSteering(
    session: PageSession, run: String, record: JSONObject, agentName: String, me: JSONObject?, canSteer: Boolean,
) {
    val copy = session.copy
    val actions = rememberActions()
    var input by remember(run) { mutableStateOf("") }
    // New words are a new steer; only an unchanged retry keeps the key.
    var key by remember(run, input) { mutableStateOf(UUID.randomUUID().toString()) }
    var sent by remember(run) { mutableStateOf(emptyList<SentSteer>()) }
    var refusal by remember(run, input) { mutableStateOf("") }
    var tooLong by remember(run) { mutableStateOf(false) }
    val listed = record.rows("steeringInputs")
    val known = listed.map { it.id }.toSet()
    // The server's own list oldest first, then what was sent from here and is not listed yet.
    val unread = listed.filter { it.text("state") != "taken" }.sortedBy { it.text("createdAt") }.map {
        UnreadSteer(it.id, it.text("content"), it.text("state") == "waiting")
    } + sent.filter { it.id !in known }.map { UnreadSteer(it.id, it.content, !it.refused) }
    unread.forEach { steer ->
        ThoughtPersonRow(
            session, me?.conversationLabel()?.ifEmpty { null } ?: copy("You"), me, false, session.route.user,
            steer.content,
        ) {
            NessieText(
                if (steer.waiting) copy("%@ reads this at its next step", agentName)
                else copy("%@ didn’t read this", agentName),
                role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
            )
        }
    }
    if (!canSteer) return
    fun send() {
        val content = input.trim()
        if (content.isEmpty()) return
        // A password or key never goes into a run's record.
        if (ChatSecretScan.capture(content) != null) {
            refusal = copy("That looks like it contains a password or key. Remove it, then send again.")
            return
        }
        if (content.length > STEER_LIMIT) {
            tooLong = true
            return
        }
        val steer = SentSteer(key, content)
        actions.submit(run, copy("Could not complete this action. Try again.")) {
            sent = sent.filter { it.id != steer.id } + steer
            try {
                session.post("/api/v1/agents/runs/${segment(run)}/steer",
                    cardJson("content" to content, "id" to steer.id))
                input = ""
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                sent = sent.filter { it.id != steer.id }
                if ((error as? PageFailure)?.detail?.text("code") != "RUN_NOT_STEERABLE") throw error
                // The run stopped before the steer reached it: the words stay, marked as not read.
                sent = sent + SentSteer(steer.id, content, refused = true)
                input = ""
            }
        }
    }
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    if (refusal.isNotEmpty()) NessieNotice(refusal, tone = NessieTone.Danger)
    NessieComposer(
        input, { input = it }, copy("Message %@", agentName), ::send, isBusy = actions.busy != null,
        canSend = input.isNotBlank() && actions.busy == null,
    )
    NessieText(copy("%@ reads this at its next step · kept in its thought process", agentName),
        role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
    NessieConfirm(
        tooLong, copy("That's too long for chat"), copy("Insert first %@ characters", STEER_LIMIT),
        copy("Cancel"), onConfirm = { input = input.take(STEER_LIMIT) }, onDismiss = { tooLong = false },
        destructive = false,
    )
}
