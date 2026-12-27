package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

/** What a page can do with the review it shows. The example can only be read. */
internal class ReviewCommands(
    val openFinding: (String) -> Unit,
    /** Where the findings' tickets are worked on. Null on the example, which has none. */
    val openBoard: (() -> Unit)? = null,
    val busy: Boolean = false,
    /** Shows another review; an empty id goes back to the latest. */
    val showReview: ((String) -> Unit)? = null,
    val control: (action: String, track: String) -> Unit = { _, _ -> },
    /** Asks before a track is stopped: it does not carry on from there. */
    val stop: (track: String) -> Unit = {},
    val fixAccess: () -> Unit = {},
    /** Starts the project's first review. */
    val start: (() -> Unit)? = null,
    val openReport: ((JSONObject) -> Unit)? = null,
    val generateReport: (() -> Unit)? = null,
)

/** The review on the page when it is not the latest one. */
internal fun olderReview(detail: JSONObject): JSONObject? {
    val latest = detail.obj("project").optJSONObject("review")?.id
    return detail.rows("reviews").firstOrNull { it.id == detail.text("reviewId") && it.id != latest }
}

/**
 * A project's reviews: how the latest one stands, what it found and what was decided about it, its reports
 * and what it checked. A security project, the Architecture section of any other project and the example
 * report draw this one view.
 */
@Composable
internal fun SecurityReview(
    session: PageSession, detail: JSONObject, view: ReviewView, picture: FindingsPicture, commands: ReviewCommands,
) {
    val project = detail.obj("project")
    val security = project.optBoolean("security")
    val repository = project.obj("repository").text("label")
    // A security project is its own page; anywhere else the project's section tabs already name it.
    if (security) {
        NessiePageHeader(project.text("name"), subtitle = repository.ifEmpty { null })
    } else if (repository.isNotEmpty()) {
        NessiePageMargin {
            NessieText(repository, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
        }
    }
    val latest = project.optJSONObject("review")
    val reviews = detail.rows("reviews")
    val older = olderReview(detail)
    val review = older ?: latest
    if (review == null) {
        NoReview(session, project, commands.start)
        return
    }
    ReviewStatus(session, project, review, older != null, commands)
    val reports = detail.rows("reports")
    NessieTabStrip(
        value = view.tab, onChange = { if (it != view.tab) view.showTab(it) },
        tabs = REVIEW_TABS.map { tab ->
            val count = when (tab) {
                "findings" -> picture.count("all")
                "reports" -> reports.size
                "reviews" -> reviews.size
                else -> 0
            }
            NessieTab(tab, session.deep("review.tabs.$tab"), count = count)
        },
    )
    when (view.tab) {
        "reports" -> ReportList(session, reports, commands)
        "checked" -> ReviewCoverage(session, detail.optJSONObject("coverage"))
        "reviews" -> ReviewList(session, reviews, review.id, latest?.id.orEmpty(), security, commands)
        else -> FindingsTab(
            session, view, picture,
            empty = { NoFindings(session, project, review, older != null) }, openFinding = commands.openFinding,
            openBoard = commands.openBoard,
        )
    }
}

@Composable
private fun NoReview(session: PageSession, project: JSONObject, start: (() -> Unit)?) {
    val security = project.optBoolean("security")
    val repository = project.obj("repository")
    val message = when {
        security -> session.deep(
            "review.first.text", "branch" to repository.text("branch"), "repository" to repository.text("label"),
        )
        project.optBoolean("canEdit") -> session.deep("architecture.first.text")
        else -> session.deep("architecture.first.readOnly")
    }
    NessieEmptyState(
        session.deep(if (security) "review.first.title" else "architecture.first.title"),
        message = message, icon = NessieIconName.ShieldCheck,
    ) {
        if (start != null) {
            NessieButton(session.deep("review.start"), onClick = start, variant = NessieButtonVariant.Primary)
        }
    }
}

/** A review with nothing to list: it is still looking, or it found nothing. */
@Composable
private fun NoFindings(session: PageSession, project: JSONObject, review: JSONObject, older: Boolean) {
    val paused = review.optBoolean("paused")
    val looking = paused || !older && reviewActive(review)
    NessieEmptyState(
        session.deep(if (looking) "findings.empty.running.title" else "findings.empty.clean.title"),
        message = when {
            paused -> session.reviewLine(review, project.obj("repository").text("label"))
            looking -> session.deep("findings.empty.running.text")
            else -> session.deep("findings.empty.clean.text")
        },
        icon = NessieIconName.ShieldCheck,
    )
}
