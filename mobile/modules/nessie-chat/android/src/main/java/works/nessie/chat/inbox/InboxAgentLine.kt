package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** What the channel's agent is doing with this conversation, in the web's words. */
private fun PageSession.agentSentence(automation: JSONObject, email: Boolean): String {
    val draft = automation.text("mode") == "draft"
    val detail = automation.text("detail")
    val key = when (automation.text("state")) {
        "on" -> if (email) { if (draft) "emailOnDraft" else "emailOnRequest" } else { if (draft) "onDraft" else "on" }
        "working" -> if (email) "emailWorking" else "working"
        "awaiting_approval" -> if (email) "emailAwaitingApproval" else "awaitingApproval"
        "paused_by_person" -> if (email) "emailPausedByPerson" else "pausedByPerson"
        "paused_by_agent" -> if (detail.isEmpty()) "pausedByAgentNoDetail" else "pausedByAgent"
        "paused_limit" -> if (email) "emailPausedLimit" else "pausedLimit"
        else -> if (email) "emailPausedAuthority" else "pausedAuthority"
    }
    val name = automation.obj("agent").text("name").ifEmpty { inbox("agents.anAgent") }
    return inbox("agentLine.$key", "agent" to name, "detail" to detail)
}

/** One line under the reader's header, and the things a person can do about what it says. */
@Composable
internal fun InboxAgentLine(
    session: PageSession, base: String, conversation: JSONObject, actions: PageActions, invalidate: () -> Unit,
) {
    val automation = conversation.obj("automation")
    val state = automation.text("state")
    if (state.isEmpty() || state == "off") return
    val email = conversation.text("provider") == "email"
    val account = "/comms/accounts/" + segment(conversation.text("endpointId"))
    val thread = automation.obj("activity").text("threadId")
    PageNote(session.agentSentence(automation, email))
    if (automation.optBoolean("canResume")) {
        PageButton(session.inbox(if (email) "agentLine.emailResume" else "agentLine.resume"), actions.busy == null) {
            actions.submitRecovering("resume", { error ->
                if (error.accessLost) invalidate() else actions.refresh()
                val failure = error as? PageFailure
                session.inbox(when {
                    failure?.detail?.text("code") == "NO_RESPONDER" ->
                        if (email) "agentLine.emailNoResponder" else "agentLine.noResponder"
                    failure?.code == "HTTP_409" -> "agentLine.changed"
                    else -> "reader.actionError"
                })
            }) {
                session.exchange("$base/automation/resume", "POST",
                    JSONObject().put("expectedRevision", conversation.optInt("revision")))
                actions.refresh()
            }
        }
    }
    if (state == "awaiting_approval" && email) InboxDraftApproval(session, base, actions)
    if (email || state == "paused_authority") {
        NessieLink(session.inbox("agentLine.openChannel"), onClick = { session.open(account) })
    }
    if (thread.isNotEmpty()) {
        val review = state == "awaiting_approval" && !email
        NessieLink(session.inbox(if (review) "agentLine.review" else "agentLine.activity"),
            onClick = { session.open(clientsQuery("$account/activity", mapOf("thread" to thread))) })
    }
}
