package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/**
 * One owner action on a session, a message, an interrupt or an answer, from the press to the computer's word on it.
 * The body names the action by an id this screen chose, so a retry after a lost response repeats that action and
 * never sends a second one. Ported from admin/src/facades/executors/session-actions.ts.
 */
internal class DevSessionAction(private val scope: CoroutineScope) {
    var submitted by mutableStateOf<JSONObject?>(null)
        private set
    private var outcome by mutableStateOf<JSONObject?>(null)

    /** The server's code when it refused the action outright; nothing was stored. */
    var refused by mutableStateOf<String?>(null)
        private set
    var statusFailed by mutableStateOf(false)
        private set
    private var posting by mutableStateOf(false)
    private var postFailed by mutableStateOf(false)
    private var tracked by mutableStateOf<String?>(null)
    private var round by mutableIntStateOf(0)
    var onReceived: (() -> Unit)? = null
    var onRefused: (() -> Unit)? = null

    /** Questions whose answers were typed masked; they are dropped as soon as the server has them. */
    private var masked = emptySet<String>()

    val state get() = outcome?.text("state").orEmpty()
    val code get() = outcome?.text("code").orEmpty()
    val busy get() = posting || (tracked != null && outcome == null) || state == "pending"

    /** The server did not confirm it has the action; Retry repeats the same id. */
    val unconfirmed get() = refused == null && (postFailed || (submitted != null && tracked == null && !posting))

    /** The id of an action the computer has finished with, whatever it said. */
    val settledId get() = if (state.isEmpty() || state == "pending") "" else tracked.orEmpty()
    val pollKey get() = "${tracked.orEmpty()}-$round"
    val kind get() = submitted?.text("kind").orEmpty()
    val submittedId get() = submitted?.text("id").orEmpty()
    val sentText get() = submitted?.text("message")?.ifEmpty { submitted?.obj("answer")?.text("feedback") }.orEmpty()

    fun submit(session: PageSession, base: String, body: JSONObject, maskedIds: Set<String> = emptySet()) {
        if (!session.active()) return
        submitted = body
        outcome = null
        tracked = null
        refused = null
        statusFailed = false
        masked = maskedIds
        post(session, base)
    }

    fun retry(session: PageSession, base: String) = post(session, base)

    /** An attempt kept on the device from before the screen was left. */
    fun recover(body: JSONObject, received: Boolean) {
        if (submitted != null) return
        submitted = body
        if (received) tracked = body.text("id")
    }

    private fun post(session: PageSession, base: String) {
        val body = submitted ?: return
        if (posting || !session.active()) return
        posting = true
        postFailed = false
        scope.launch {
            try {
                val value = session.post("$base/actions", body)
                tracked = value.id
                outcome = value
                forgetSecrets()
                posting = false
                onReceived?.invoke()
            } catch (cancelled: CancellationException) {
                posting = false
                postFailed = true
                throw cancelled
            } catch (error: Exception) {
                val status = (error as? PageFailure)?.code?.removePrefix("HTTP_")?.toIntOrNull()
                posting = false
                if (status != null && status in 400..499 && status != 408 && status != 429) {
                    refused = (error as PageFailure).detail?.text("code")?.ifEmpty { null } ?: "UNKNOWN"
                    forgetSecrets()
                    onRefused?.invoke()
                } else postFailed = true
            }
        }
    }

    /** Follows the action's own status until it settles. Run from the composable that shows it. */
    suspend fun follow(session: PageSession, base: String) {
        while (session.active()) {
            val id = tracked ?: return
            if (state.isNotEmpty() && state != "pending") return
            delay(1_000L)
            if (check(session, base, id)) return
        }
    }

    fun refetch(session: PageSession, base: String) {
        val id = tracked ?: submittedId.ifEmpty { return }
        round++
        scope.launch { check(session, base, id) }
    }

    /** True when this reader may no longer ask. */
    private suspend fun check(session: PageSession, base: String, id: String): Boolean = try {
        val value = session.get("$base/actions/${segment(id)}")
        if (value.id == id && tracked == id) {
            outcome = value
            statusFailed = false
        }
        false
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        statusFailed = true
        error is PageFailure && error.code in setOf("HTTP_403", "HTTP_404", "HTTP_410")
    }

    private fun forgetSecrets() {
        val body = JSONObject(submitted?.toString() ?: return)
        val answer = body.optJSONObject("answer") ?: return
        answer.remove("secret")
        answer.optJSONArray("answers")?.let {
            val kept = answer.rows("answers").filter { row -> row.text("questionId") !in masked }
            answer.put("answers", JSONArray(kept))
        }
        submitted = body
    }
}

/**
 * Where one action stands: refused, waiting, accepted, unconfirmable or expired, and Retry when the server never said
 * it had the action. A message and an answer bring their own sentences.
 */
@Composable
internal fun DevSessionDelivery(
    session: PageSession, base: String, action: DevSessionAction,
    describe: (String) -> String, describeRefusal: (String) -> String,
    extra: (@Composable (String) -> Unit)? = null,
) {
    LaunchedEffect(action.pollKey, session.route.owner) { action.follow(session, base) }
    action.refused?.let { NessieNotice(describeRefusal(it), tone = NessieTone.Warning) }
    val state = action.state
    if (state.isNotEmpty()) {
        NessieNotice(describe(state), tone = when (state) {
            "failed" -> NessieTone.Danger
            "outcome_unknown", "expired" -> NessieTone.Warning
            else -> NessieTone.Neutral
        })
        extra?.invoke(state)
    }
    if (action.unconfirmed) {
        NessieNotice(session.dev("chat.error"), tone = NessieTone.Danger)
        NessieButton(session.dev("chat.retry"), onClick = { action.retry(session, base) })
    }
    if (action.statusFailed) {
        NessieNotice(session.dev("chat.statusError"), tone = NessieTone.Danger)
        NessieButton(session.dev("chat.retry"), onClick = { action.refetch(session, base) })
    }
}
