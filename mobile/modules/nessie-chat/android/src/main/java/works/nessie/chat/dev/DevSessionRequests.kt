package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** How a session's requests are read. Ported from admin/src/lib/executor-session-requests.ts. */
internal object DevRequests {
    val approvalKinds = setOf("command", "file_change", "permission")
    private val refusals = mapOf(
        "EXECUTOR_SESSION_ANSWER_INVALID" to "invalid",
        "EXECUTOR_SESSION_REQUEST_ALREADY_ANSWERED" to "alreadyAnswered",
        "EXECUTOR_SESSION_REQUEST_NOT_ANSWERABLE" to "notAnswerable",
        "EXECUTOR_SESSION_REQUEST_NOT_PENDING" to "notPending",
        "EXECUTOR_STATE_TRANSITION_INVALID" to "unavailable",
    )
    private val settledDecisions = mapOf(
        "accept" to "approved", "accept_for_session" to "approvedForSession",
        "cancel" to "declinedAndStopped", "decline" to "declined",
    )

    fun refusalKey(code: String) = refusals[code] ?: "other"

    fun byOpened(requests: List<JSONObject>, pending: Boolean) =
        requests.filter { (it.text("status") == "pending") == pending }.sortedBy { it.text("openedAt") }

    /** The provider's own buttons, or the two every provider accepts. */
    fun decisions(request: JSONObject) = request.cardStrings("decisions").ifEmpty { listOf("accept", "decline") }

    /** The approval a message typed while it waits declines: the oldest answerable one that takes a decline. */
    fun declinedByMessage(requests: List<JSONObject>) = byOpened(requests, pending = true).firstOrNull {
        it.text("kind") in approvalKinds && it.optBoolean("answerable") && "decline" in decisions(it)
    }

    /** [local] is what this screen answered: a decision, `answers`, `secret` or `refused`. */
    fun settledKey(request: JSONObject, local: String?): String {
        val reason = request.text("reason")
        when (request.text("status")) {
            "cancelled" -> return if (reason == "turn_interrupted") "interrupted" else "cancelled"
            "expired" -> return when (reason) {
                "provider_exited" -> "providerExited"
                "executor_restarted" -> "computerRestarted"
                else -> "expired"
            }
        }
        if (reason == "answered_elsewhere") return "answeredElsewhere"
        if (local != null && local in settledDecisions) return local
        // Read back after a reload, or answered by somebody else: said without "you".
        settledDecisions[request.text("decision")]?.let { return it }
        if (request.text("kind") == "secret") {
            return if (request.text("destination").isEmpty()) "secretSent" else "secretSaved"
        }
        return "answered"
    }

    fun decisionKey(decision: String, kind: String): String {
        if (!decision.startsWith("accept")) return "request.decision.$decision"
        return "request.decision." + (if (kind == "permission") "allow." else "approve.") + decision
    }
}

/** What every request card on one session's screen knows about where it is. */
internal class DevSessionContext(
    val session: PageSession, val base: String, val computer: String,
    /** The coding agent asking, in its everyday name. */
    val program: String,
    val canInteract: Boolean, val online: Boolean, val model: DevSessionModel, val refresh: () -> Unit,
)

/** What still waits, one card per request; what settled before this screen answered anything folds away above. */
@Composable
internal fun DevSessionRequests(context: DevSessionContext, requests: List<JSONObject>) {
    val settled = DevRequests.byOpened(requests, pending = false)
    val earlier = settled.filter { it.id !in context.model.answered }
    val shown = settled.filter { it.id in context.model.answered } + DevRequests.byOpened(requests, pending = true)
    if (earlier.isNotEmpty()) {
        NessieDisclosure(context.session.devCount("request.earlier", earlier.size), context.model.showsEarlier,
            { context.model.showsEarlier = it }) {
            earlier.forEach { key(it.id) { DevSessionRequestCard(context, it) } }
        }
    }
    shown.forEach { key(it.id) { DevSessionRequestCard(context, it) } }
}
