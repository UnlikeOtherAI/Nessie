package works.nessie.chat

/** What was asked of the brief API: a refusal's words depend on it. */
internal enum class ResearchAction { Create, Reply, Start, Cancel, Deliver }

/** [retrySame]: sending the same thing again with the same key could succeed, and is never done twice. */
internal data class ResearchRefusal(val message: String, val retrySame: Boolean)

/** Why research cannot start yet, as the readiness screen words it for this viewer. */
internal fun researchReadiness(t: PageCopy, state: String, admin: Boolean): Pair<String, String> = when (state) {
    "team_off" -> t("DeepWater is off") to t(
        if (admin) "DeepWater is off for this team. Turn it on to start research from any conversation."
        else "DeepWater is off for this team. Ask a team owner or admin to turn it on.",
    )
    "contract_outdated" -> t("DeepWater needs updating") to t(
        if (admin) "DeepWater needs updating for this team before research can start. Updating takes a moment."
        else "DeepWater needs updating for this team. Ask a team owner or admin to update it.",
    )
    "account_not_linked" -> t("Sign in to use DeepWater") to t(
        "Your sign-in isn’t linked to your organization’s account for this team. " +
            "Sign in again with your organization account to start research.",
    )
    else -> t("DeepWater isn’t available") to
        t("DeepWater can’t be reached for this team right now. Try again in a little while.")
}

/** The web's words for a refused research action (`brief-action-errors.ts`); never the server's own. */
internal fun researchRefusal(t: PageCopy, error: Exception, action: ResearchAction, admin: Boolean): ResearchRefusal {
    val failure = error as? PageFailure
    val status = failure?.code?.removePrefix("HTTP_")?.toIntOrNull()
    val code = failure?.detail?.text("code").orEmpty()
    fun refused(key: String) = ResearchRefusal(t(key), false)
    fun again(key: String) = ResearchRefusal(t(key), true)
    // An answer that could not be read: the server took the action, and the same key replays it.
    if (error is org.json.JSONException || code == "INVALID_RESPONSE") {
        return again(if (action == ResearchAction.Create)
            "Nessie opened the brief, but its answer couldn’t be read. Press Plan with DeepWater again to open it."
            else "Nessie took that, but its answer couldn’t be read. Here is where it stands now.")
    }
    if (failure == null || (status == null && code.isEmpty())) {
        return again(if (action == ResearchAction.Create)
            "Nessie didn’t answer. Check your connection, then press Plan with DeepWater again — " +
                "if your brief was already opened, that same brief opens."
            else "Nessie didn’t answer. Check your connection, then try again.")
    }
    return when (code) {
        "DEEP_WATER_BRIEF_REVISION_CONFLICT" ->
            refused("The brief changed just before you sent that. Check it, then try again.")
        "DEEP_WATER_BRIEF_BUSY" -> refused(when (action) {
            ResearchAction.Cancel ->
                "DeepWater is still opening this brief, so it can’t be stopped yet. Try again in a few minutes."
            ResearchAction.Reply, ResearchAction.Start ->
                "DeepWater is still working on the last change to this brief. Try again once it has answered."
            else -> "DeepWater is busy just now. Try again in a moment."
        })
        "DEEP_WATER_BRIEF_NOT_EDITABLE" -> refused("This brief can’t be changed any more.")
        "DEEP_WATER_BRIEF_INCOMPLETE" -> refused("Add at least one pillar before you start the research.")
        "DEEP_WATER_BRIEF_THREAD_FORBIDDEN" ->
            refused("You can’t post in this conversation, so research can’t be started from it.")
        "DEEP_WATER_TEAM_MISMATCH" ->
            refused("This conversation belongs to another team. Switch to that team to start research here.")
        "DEEP_WATER_NOT_READY" -> {
            val reason = failure.details?.text("reason").orEmpty()
            if (reason in setOf("team_off", "contract_outdated", "account_not_linked", "unavailable")) {
                ResearchRefusal(researchReadiness(t, reason, admin).second, false)
            } else refused("DeepWater isn’t ready for your team right now.")
        }
        "DEEP_WATER_RESEARCH_NOT_FOUND" -> refused("This research isn’t available to you any more.")
        "DEEP_WATER_RUN_NOT_CANCELLABLE" -> refused("This research can’t be cancelled now.")
        "DEEP_WATER_DELIVERY_NOT_BLOCKED" -> refused("This research no longer needs retrying.")
        "SECRET_INTERCEPTED" ->
            refused("That looks like it contains a password or key. Remove it, then send again.")
        "THREAD_NOT_FOUND" -> refused("This conversation isn’t available any more.")
        else -> if (status != null && status >= 500) again("Nessie couldn’t take that just now. Try again.")
            else refused("That couldn’t be done. Try again.")
    }
}
