package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

internal data class ResearchSubmission(
    val id: String, val operation: String, val previous: JSONObject,
    val pillars: List<String>?, val settings: Map<String, Any>,
)

internal fun researchActionInFlight(hasAction: Boolean, hasError: Boolean): Boolean = hasAction && !hasError

internal fun researchActionErrorKey(code: String): String = when (code) {
    "busy" -> "DeepWater’s research planner is still answering. Try again once it has replied."
    "revision_conflict" -> "The brief changed just before you sent that. Check it, then try again."
    "not_ready" -> "DeepWater isn’t ready for your team right now."
    "brief_limit" -> "You have too many research briefs open. Start or cancel one, then try again."
    "message_limit" -> "This brief has reached its message limit. Start the research, or open a new brief."
    "budget_exceeded" -> "Your organisation does not have enough credit left for this research."
    "forbidden" -> "You cannot do that on this research brief."
    "identity_required" -> "Sign in again to continue this brief."
    "not_drafting" -> "This brief has already been started or closed."
    "unavailable" -> "DeepWater could not be reached. Try again in a moment."
    else -> "DeepWater could not accept that request."
}

internal fun researchCancelErrorKey(code: String): String = when (code) {
    "unavailable" -> "DeepWater could not be reached, so this research was not cancelled. Try again in a few minutes."
    "identity_required" ->
        "Your sign-in could not be confirmed, so this research was not cancelled. Sign in again, then try again."
    "not_ready" -> "DeepWater is not ready for this team right now, so this research was not cancelled."
    "forbidden" -> "DeepWater did not accept this cancellation, so the research is still open."
    else -> "DeepWater could not cancel this research, so it is still open. Try again."
}

@Composable
internal fun ResearchStatus(t: PageCopy, status: String) {
    val (label, tone) = when (status) {
        "drafting" -> "Agreeing the brief" to NessieTone.Accent
        "starting" -> "Starting" to NessieTone.Info
        "running" -> "Researching" to NessieTone.Info
        "completed" -> "Finished" to NessieTone.Success
        "failed" -> "Didn’t finish" to NessieTone.Danger
        "cancelled" -> "Cancelled" to NessieTone.Neutral
        else -> return
    }
    NessiePill(t(label), tone = tone)
}

@Composable
internal fun ResearchRunOutcome(t: PageCopy, run: JSONObject, legacy: Boolean) {
    if (legacy) NessieText(t("This research was started before research briefs, so it has no brief to show."))
    val delivery = run.obj("delivery")
    when (run.text("status")) {
        "starting" -> NessieText(t("Starting the research…"))
        "running" -> if (delivery.text("state") != "blocked") {
            NessieText(t("DeepWater is researching. The result will come back to this conversation."))
        }
        "completed" -> {
            if (!run.isNull("sourceCount")) NessieText(t("Sources: %lld", run.optInt("sourceCount")))
            if (run.text("reportKind") == "summary" && run.text("outputTier") != "summary") {
                NessieText(t("Research summary (the full report could not be written)."))
            }
            if (run.optBoolean("truncated")) {
                val noun = t(if (run.text("reportKind") == "summary") "summary" else "report")
                NessieText(t("The %@ was too long to keep in full, so the end is missing.", noun))
            }
        }
        "failed" -> {
            NessieErrorState(run.obj("failure").text("message").ifBlank { t("This research didn’t finish.") },
                title = t("This research didn’t finish.").takeIf { run.obj("failure").text("message").isNotBlank() },
                layout = NessieStateLayout.Inline)
        }
        "cancelled" -> NessieText(t("This research was cancelled."))
    }
    ResearchStageRows(t, run)
    val progress = run.obj("progress")
    val underway = run.text("status") in setOf("starting", "running")
    if (underway && !progress.isNull("percent")) {
        NessieProgressBar(progress.optInt("percent") / 100f, t("In progress"))
    }
    if (underway) {
        progress.text("note").takeIf { it.isNotBlank() }?.let { NessieText(it) }
        ResearchFacts(t, run)
    }
    if (delivery.text("state") == "blocked") {
        val retry = run.obj("viewer").optBoolean("canRetryDelivery")
        val unavailable = "The result couldn’t be saved to Documents yet. The person who asked for it can retry."
        val message = when (delivery.text("blockedReason")) {
            "knowledge_destination_unavailable" -> if (retry)
                "Its page in Documents was deleted or changed before the " +
                    "result could be saved. Retry import puts it back."
                else unavailable
            "ledger_unavailable" -> if (retry)
                "DeepWater couldn’t hand the report over just now. Retry import to try again."
                else unavailable
            "requester_identity_changed" ->
                "The permission for this research is no longer valid. The requester needs to start a new brief."
            "report_expired" -> "The report is no longer available to import."
            "report_malformed" -> "The report couldn’t be read."
            else -> unavailable
        }
        NessieErrorState(t(message), layout = NessieStateLayout.Inline)
    }
}

/** The stages the server says the research has reached. */
@Composable
internal fun ResearchStageRows(t: PageCopy, run: JSONObject) {
    run.rows("stages").forEach { stage ->
        val id = stage.text("id")
        if (id == "final_report" && run.text("outputTier") == "summary") return@forEach
        val label = when (id) {
            "setup" -> "Setup"
            "search" -> "Search"
            "research" -> "Research"
            "summary" -> "Compile summary"
            "final_report" -> "Compile final report"
            else -> return@forEach
        }
        val state = when (stage.text("state")) {
            "active" -> "In progress"
            "completed" -> "Completed"
            "failed" -> "Failed"
            "stopped" -> "Stopped"
            "skipped" -> "Skipped"
            else -> "Pending"
        }
        NessieListRow(t(label), subtitle = t(state))
    }
}

/** The sources found so far and how long the research has been running. */
@Composable
internal fun ResearchFacts(t: PageCopy, run: JSONObject) {
    val progress = run.obj("progress")
    val found = if (progress.isNull("sourcesFound")) null else progress.optInt("sourcesFound").let { count ->
        val few = t.locale.language == "cs" && count in 2..4
        val form = if (count == 1) "one" else if (few) "few" else "other"
        t("deepWater.sourcesFound_$form").replace("%@", count.toString())
    }
    val elapsed = if (run.isNull("startedAt")) null else researchElapsedWords(run.text("startedAt"))
    val facts = listOfNotNull(found, elapsed?.let { t("Running for %@", it) })
    if (facts.isNotEmpty()) {
        NessieText(facts.joinToString(" · "), role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
    }
}
