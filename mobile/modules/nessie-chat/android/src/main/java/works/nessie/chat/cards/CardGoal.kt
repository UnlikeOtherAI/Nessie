package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Where a goal stands and what may be done about it, as the server says for this viewer. */
@Composable
internal fun CardGoalControls(
    card: ConversationCard, goal: JSONObject, actions: PageActions, refreshing: Boolean, onChanged: () -> Unit,
) {
    val revision = goal.optInt("revision")
    if (revision <= 0) return
    val t = card.t
    val owner = goal.obj("owner")
    var confirming by remember(owner.id, revision) { mutableStateOf(false) }
    val criteria = goal.rows("criteria")
    fun press(action: String) {
        val kind = segment(owner.text("kind"))
        val id = segment(owner.id)
        if (refreshing || kind.isEmpty() || id.isEmpty()) return
        actions.submitRecovering("goal:$action", {
            onChanged()
            t("Goal action failed")
        }) {
            card.session.post("/api/v1/tasks/goals/$kind/$id",
                cardJson("revision" to revision, "action" to action))
            onChanged()
        }
    }
    if (owner.text("kind") == "ticket_work") CardText(goal.text("objective"))
    val state = when (goal.text("state")) {
        "active" -> t("Active")
        "waiting" -> t("Waiting")
        "paused" -> t("Paused")
        "blocked" -> t("Blocked")
        "budget_limited" -> t("Budget limited")
        "complete" -> t("Complete")
        "cancelled" -> t("Cancelled")
        else -> goal.text("state")
    }
    CardText(state, role = NessieTextRole.CaptionStrong)
    CardText(goal.text("blocker"), color = NessieColorRole.InkMuted)
    criteria.forEach { CardText("• " + it.text("requirement"), role = NessieTextRole.Caption) }
    val idle = actions.busy == null && !refreshing
    if (goal.optBoolean("canPause")) NessieButton(t("Pause"), enabled = idle, onClick = { press("pause") })
    if (goal.optBoolean("canResume")) NessieButton(t("Resume"), enabled = idle, onClick = { press("resume") })
    if (goal.optBoolean("canStop")) {
        NessieButton(t("Stop"), enabled = idle, destructive = true, onClick = { confirming = true })
        if (criteria.isNotEmpty()) CardText(t("Ask in this conversation to amend the goal."))
    }
    if (confirming) NessieConfirm(true, t("Stop"), t("Stop"), t("Cancel"),
        onConfirm = { confirming = false; press("stop") }, onDismiss = { confirming = false })
}

/** A job that cannot be read still has a goal its owner may pause or stop. */
@Composable
internal fun CardOutcomeUnavailable(card: ConversationCard, id: String, actions: PageActions) {
    val path = "/api/v1/tasks/goals/outcome_job/$id"
    val read = readPage(path, actions.version) { card.session.get(path) }
    val goal = read.value
    NessieCard {
        CardProse(card.session, card.twin)
        CardText(card.t("This job is unavailable or your access has changed."))
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (!read.failed && goal != null && goal.obj("owner").id == id) {
            CardGoalControls(card, goal, actions, read.loading) { actions.refresh(); card.refresh() }
        }
        NessieButton(card.t("Try again"), onClick = actions::refresh)
    }
}
