package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

internal fun reviewActive(review: JSONObject?): Boolean = review?.text("state") in setOf("running", "preparing")

internal fun PageSession.reviewStateLabel(state: String, paused: Boolean): String =
    deep("reviewState.${if (paused) "paused" else state}")

internal fun reviewStateTone(state: String, paused: Boolean): NessieTone =
    if (paused) NessieTone.Warning else deepReviewTone(state)

/** The tracks a review runs; before it says, the ones the project runs. */
internal fun reviewTracks(review: JSONObject, project: JSONObject): List<String> =
    review.words("tracks")
        .ifEmpty { review.rows("parts").map { it.text("kind") } }
        .ifEmpty { project.words("defaultTracks") }
        .ifEmpty { REVIEW_TRACKS }

internal fun PageSession.reviewLine(review: JSONObject, repository: String): String {
    val branch = "branch" to review.text("branch")
    val commit = "commit" to review.text("commit")
    if (review.optBoolean("paused")) return deep("review.paused", branch, commit)
    return when (val state = review.text("state")) {
        "preparing" -> deep("review.preparing", branch, "repository" to repository)
        "running" -> deep("review.running", branch, commit, "when" to copy.date(review.text("startedAt")))
        else -> deep(
            "review.$state", branch, commit,
            "date" to copy.date(review.text("finishedAt").ifEmpty { review.text("startedAt") }),
        )
    }
}

/**
 * How the review on the page stands: its state in a line, what needs somebody, and each track while there
 * is something to follow or to do about it.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun ReviewStatus(
    session: PageSession, project: JSONObject, review: JSONObject, older: Boolean, commands: ReviewCommands,
) {
    val security = project.optBoolean("security")
    val canEdit = project.optBoolean("canEdit")
    val repository = project.obj("repository").text("label")
    val state = review.text("state")
    val paused = review.optBoolean("paused")
    val parts = review.rows("parts")
    val running = state == "preparing" || state == "running"
    // Its card says why it stopped and has the button that carries on.
    val needsSomebody = paused || state == "stuck" || state == "failed"
    val follow = !older && (running || needsSomebody || security && parts.size > 1)
    val controls = canEdit && review.text("jobId").isNotEmpty()
    val line = session.reviewLine(review, repository)

    NessiePageMargin {
        NessieCard {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            ) {
                NessiePill(session.reviewStateLabel(state, paused), tone = reviewStateTone(state, paused))
                if (review.text("scopeKind") == "partial") {
                    val since = review.text("changedSince").ifEmpty { "HEAD" }
                    NessiePill(session.deep("tracks.partialBadge", "ref" to since), tone = NessieTone.Info)
                }
                if (security) reviewTracks(review, project).forEach { TrackPill(session, it) }
            }
            NessieText(line, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            val total = parts.sumOf { it.optInt("total") }
            if (follow && total > 0) {
                val done = parts.sumOf { it.optInt("done") }
                NessieProgressBar(done.toFloat() / total, session.deep("review.progress"))
                NessieText(
                    session.deep("review.progressCount", "done" to done, "total" to total) +
                        " (${Math.round(done * 100f / total)}%)",
                    role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle,
                )
            }
            // A review's only track is the whole review: its reason and controls are the review's.
            if (follow && parts.size == 1) TrackRest(session, review, parts.first(), controls, commands)
            if (follow && running) {
                NessieText(
                    session.deep("review.runningNote"),
                    role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle,
                )
            }
        }
    }
    if (older) {
        NessieNotice(session.deep("reviews.older", "date" to session.copy.date(review.text("startedAt")))) {
            NessieButton(
                session.deep("reviews.showLatest"), onClick = { commands.showReview?.invoke("") },
                size = NessieButtonSize.Compact,
            )
        }
    } else if (review.text("stuck") == "access") {
        // "Needs you" has many causes; only a refused repository has words of its own, as on the web.
        NessieNotice(session.deep("review.stuckAccess", "repository" to repository), tone = NessieTone.Warning) {
            if (canEdit) {
                NessieButton(
                    session.deep("review.fixAccess"), onClick = commands.fixAccess,
                    size = NessieButtonSize.Compact,
                )
            }
        }
    }
    if (follow && parts.size > 1) {
        parts.forEach { TrackCard(session, review, it, controls, commands) }
    }
}

@Composable
internal fun TrackPill(session: PageSession, track: String) {
    val tone = when (track) {
        "security" -> NessieTone.Info
        "decepticon" -> NessieTone.Danger
        else -> NessieTone.Success
    }
    NessiePill(session.deep("tracks.$track.label"), tone = tone)
}

/** How far one track is, from nought to one. */
private fun partProgress(part: JSONObject): Float {
    val total = part.optInt("total")
    val share = when {
        !part.isNull("completion") -> part.optDouble("completion").toFloat()
        total <= 0 -> if (part.text("state") == "finished") 1f else 0f
        else -> part.optInt("done").toFloat() / total
    }
    return share.coerceIn(0f, 1f)
}

/** A track's state and whether it is paused; one that has not said is where its review is. */
private fun standing(part: JSONObject, review: JSONObject): Pair<String, Boolean> {
    val said = if (part.text("state").isEmpty()) review else part
    return said.text("state") to said.optBoolean("paused")
}

/** Why a track stands still, where that needs saying. */
private fun PageSession.trackReason(part: JSONObject, state: String): String? {
    val left = part.optInt("total") - part.optInt("done")
    return when {
        state == "failed" && part.text("decepticonStage") == "misconfigured" -> deep("tracks.reason.noRules")
        state == "stuck" && left > 0 -> projCount("deepTest.tracks.reason.unfinished", left)
        // The engine writes a reason for every state; only these need one.
        state in setOf("failed", "preparing", "stuck") -> part.text("statusReason").ifEmpty { null }
        else -> null
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TrackCard(
    session: PageSession, review: JSONObject, part: JSONObject, controls: Boolean, commands: ReviewCommands,
) {
    val kind = part.text("kind")
    val (state, paused) = standing(part, review)
    val total = part.optInt("total")
    val stage = part.text("decepticonStage")
    val progress = partProgress(part)
    val label = when {
        state == "failed" && stage == "misconfigured" || total == 0 -> session.reviewStateLabel(state, paused)
        kind == "decepticon" && stage.isNotEmpty() -> stage
        else -> session.deep("review.progressCount", "done" to part.optInt("done"), "total" to total)
    }

    NessiePageMargin {
        NessieCard {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            ) {
                TrackPill(session, kind)
                NessiePill(session.reviewStateLabel(state, paused), tone = reviewStateTone(state, paused))
            }
            NessieText(
                projDetails(
                    label, "${Math.round(progress * 100)}%",
                    session.projCount("deepTest.tracks.findingsCount", part.optInt("findings")),
                ),
                role = NessieTextRole.Caption, color = NessieColorRole.InkMuted,
            )
            NessieProgressBar(progress, session.deep("tracks.$kind.label"))
            TrackRest(session, review, part, controls, commands)
        }
    }
}

/** Why a track stands still, and what can be done with it. */
@Composable
private fun TrackRest(
    session: PageSession, review: JSONObject, part: JSONObject, controls: Boolean, commands: ReviewCommands,
) {
    val (state, paused) = standing(part, review)
    session.trackReason(part, state)?.let {
        NessieText(it, role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle)
    }
    if (controls) TrackControls(session, part.text("kind"), state, paused, commands)
}

@Composable
private fun TrackControls(
    session: PageSession, kind: String, state: String, paused: Boolean, commands: ReviewCommands,
) {
    val actions = buildList {
        if (state == "running") add("pause" to "pause")
        if (paused) add("resume" to "resume")
        // DeepTest can only try a failed track again when it is Decepticon's.
        if (state == "stuck" || state == "failed" && kind == "decepticon") add("retry-blocked" to "retry")
        if (paused || state in setOf("preparing", "running", "stuck")) add("cancel" to "cancel")
    }
    if (actions.isEmpty()) return
    NessieButtonRow {
        actions.forEach { (action, word) ->
            NessieButton(
                session.deep("tracks.control.$word"),
                onClick = { if (action == "cancel") commands.stop(kind) else commands.control(action, kind) },
                size = NessieButtonSize.Compact, enabled = !commands.busy,
            )
        }
    }
}
