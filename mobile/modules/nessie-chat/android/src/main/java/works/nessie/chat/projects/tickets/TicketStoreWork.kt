package works.nessie.chat

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

private const val GOALS = "/api/v1/tasks/goals/ticket_work/"

/*
 * What an agent's work on a ticket does from the ticket: starting it, steering it and reading where
 * it stands (docs/standards/ticket-work.md). Every write here is refused for anyone who cannot edit
 * the ticket's board, and the server decides that live.
 */

/**
 * Asks for the exact preview of what a start would do. The answer comes back with the challenge
 * that confirms it, so a later edit to the ticket cannot replace what a person approved.
 */
internal fun TicketStore.reviewStart(triggerId: String, offered: (JSONObject) -> Unit) =
    change(session.ticket("triggers.ticket.reviewAgain")) {
        val path = "$taskPath/work/start/${segment(triggerId)}/confirmation"
        offered(session.exchange(path, "POST", JSONObject()).obj("data"))
    }

/** Starts the ticket with a trigger, against the confirmation its preview gave. */
internal fun TicketStore.startWork(
    triggerId: String, confirmation: JSONObject, queued: () -> Unit, refused: () -> Unit,
) = change(session.ticket("triggers.ticket.reviewAgain")) {
    val body = JSONObject().put("nonce", confirmation.text("nonce")).put("proof", confirmation.text("proof"))
        .put("expires", confirmation.opt("expires"))
    try {
        session.exchange("$taskPath/work/start/${segment(triggerId)}", "POST", body)
    } catch (error: PageFailure) {
        refused()
        throw error
    }
    queued()
    reread()
    readWork()
}

/** Cancels the agent's pending check-back on this ticket's live work. */
internal fun TicketStore.cancelReminder(reminderId: String) =
    change(session.ticket("triggers.ticket.workUi.reminderCancelFailed")) {
        session.exchange("$taskPath/work/reminders/${segment(reminderId)}", "DELETE")
        readWork()
    }

/**
 * Asks the server to look at the ticket's delivery again, with what a person saw of the flows only a
 * person can perform. Observations are held to the deployed revision they were seen on.
 */
internal fun TicketStore.checkLive(observations: JSONArray?, expectedSha: String) =
    change(session.ticket("verification.checkError")) {
        val body = JSONObject()
        if (observations != null) body.put("observations", observations).put("expectedDeployedSha", expectedSha)
        try {
            session.exchange("$taskPath/live-verification/check", "POST", body)
        } finally {
            readVerification()
        }
    }

/** Records a merge or assigns an independent tester (`LiveVerificationAuthorityChange`). */
internal fun TicketStore.changeVerificationAuthority(body: JSONObject, saved: () -> Unit) =
    change(session.ticket("verification.authority.saveError")) {
        session.exchange("$taskPath/live-verification/authority", "PUT", body)
        readVerification()
        saved()
    }

/** The coding sessions working the ticket, from its page in Dev. */
/** Whether this team has Dev, by the web's rule. A family has no Dev section. */
internal suspend fun TicketStore.readsDev(): Boolean {
    val context = session.get("/api/auth/me").obj("context")
    val allowed = context.optJSONArray("allowedSections")
    return context.text("teamInterface") != "family" &&
        (allowed == null || (0 until allowed.length()).any { allowed.optString(it) == "dev" })
}

internal suspend fun TicketStore.readWriters(): List<JSONObject> =
    session.get("$DEV_API/work/${segment(taskId.orEmpty())}").rows("sessions")

/** The goal a work record runs by, as the reader may see it. */
internal suspend fun TicketStore.readGoal(workId: String): JSONObject =
    withContext(PageReadMode(forceNetwork = true)) { session.get(GOALS + segment(workId)) }

/** Pauses, resumes or stops a goal, against the revision it was read at. The answer is the goal. */
internal fun TicketStore.controlGoal(workId: String, revision: Int, action: String, done: (JSONObject?) -> Unit) =
    change(session.ticket("specialistTeams.goal.failed")) {
        val body = JSONObject().put("action", action).put("revision", revision)
        val updated = try {
            session.post(GOALS + segment(workId), body)
        } catch (failure: Exception) {
            if (failure !is CancellationException && session.active()) done(null)
            throw failure
        }
        done(updated)
    }

/** Turns live work into an explicit goal. The answer is the goal. */
internal fun TicketStore.activateGoal(workId: String, done: (JSONObject) -> Unit) =
    change(session.ticket("specialistTeams.goal.failed")) {
        done(session.post(GOALS + segment(workId) + "/activate", JSONObject()))
        readWork()
    }
