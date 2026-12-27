package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private fun reviewActive(review: JSONObject?): Boolean = review?.text("state") in setOf("running", "preparing")

private fun PageSession.reviewLine(project: JSONObject): String {
    val repository = project.obj("repository").text("label")
    val review = project.optJSONObject("review") ?: return deep("review.none", "repository" to repository)
    val branch = review.text("branch")
    return when (val state = review.text("state")) {
        "preparing" -> deep("review.preparing", "branch" to branch, "repository" to repository)
        "running" -> deep(
            "review.running", "branch" to branch, "commit" to review.text("commit"),
            "when" to copy.date(review.text("startedAt")),
        )
        else -> deep(
            "review.$state", "branch" to branch, "commit" to review.text("commit"),
            "date" to copy.date(review.text("finishedAt").ifEmpty { review.text("startedAt") }),
        )
    }
}

/**
 * A security project's review: how the latest one stands, then what it found, how far it looked and the
 * reviews before it. The live project and the example report draw the same view.
 */
@Composable
internal fun SecurityReview(
    session: PageSession, detail: JSONObject, tab: String, setTab: (String) -> Unit, openFinding: (String) -> Unit,
) {
    val project = detail.obj("project")
    NessiePageHeader(project.text("name"), subtitle = project.obj("repository").text("label"))
    ReviewStatus(session, project, detail.rows("findings"))
    NessieTabStrip(
        value = tab, onChange = setTab,
        tabs = listOf("findings", "checked", "reviews").map { NessieTab(it, session.deep("review.tabs.$it")) },
    )
    when (tab) {
        "checked" -> ReviewCoverage(session, detail.optJSONObject("coverage"))
        "reviews" -> ReviewList(session, detail.rows("reviews"))
        else -> FindingList(session, project, detail.rows("findings"), openFinding)
    }
}

@Composable
private fun ReviewStatus(session: PageSession, project: JSONObject, findings: List<JSONObject>) {
    val review = project.optJSONObject("review")
    val state = review?.text("state").orEmpty()
    val active = reviewActive(review)
    // A finding stays listed once its fix is verified, so the list can be longer than what is left to do.
    val open = findings.count { it.optJSONObject("ticket")?.text("progress") != "verified" }
    val left = when {
        active || findings.isEmpty() || open == findings.size -> ""
        open == 0 -> session.deep("review.allFixed")
        else -> session.projCount("deepTest.review.stillOpen", findings.size).replace("{{open}}", open.toString())
    }
    NessiePageMargin {
        NessieCard {
            NessiePill(session.deep("reviewState.${state.ifEmpty { "none" }}"), tone = deepReviewTone(state))
            NessieText(
                listOf(session.reviewLine(project), left).filter(String::isNotEmpty).joinToString(" "),
                role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
            )
            if (active && review != null) {
                val total = review.rows("parts").sumOf { it.optInt("total") }
                val done = review.rows("parts").sumOf { it.optInt("done") }
                if (total > 0) {
                    NessieProgressBar(done.toFloat() / total, session.deep("review.progress"))
                    NessieText(
                        session.deep("review.progressCount", "done" to done, "total" to total),
                        role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle,
                    )
                }
                NessieText(
                    session.deep("review.runningNote"),
                    role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle,
                )
            }
        }
    }
    // "Needs you" has many causes; only a refused repository has words of its own, as on the web.
    if (review?.text("stuck") == "access") {
        NessiePageMargin {
            NessieNotice(
                session.deep("review.stuckAccess", "repository" to project.obj("repository").text("label")),
                tone = NessieTone.Warning,
            )
        }
    }
}

@Composable
private fun FindingList(
    session: PageSession, project: JSONObject, findings: List<JSONObject>, openFinding: (String) -> Unit,
) {
    if (findings.isEmpty()) {
        val review = project.optJSONObject("review")
        val kind = if (review == null) "noneYet" else if (reviewActive(review)) "running" else "clean"
        NessieEmptyState(
            session.deep("findings.empty.$kind.title"),
            message = session.deep(
                "findings.empty.$kind.text", "repository" to project.obj("repository").text("label"),
                "branch" to project.obj("repository").text("branch"),
            ),
            icon = NessieIconName.ShieldCheck,
        )
        return
    }
    NessieSection {
        findings.forEach { finding ->
            val severity = finding.text("severity")
            val ticket = finding.optJSONObject("ticket")
            NessieListRow(
                finding.text("title"),
                subtitle = projDetails(
                    finding.text("where"), session.deep("confidence.${finding.text("confidence")}"),
                ),
                meta = ticket?.let {
                    projDetails(it.text("key"), session.deep("ticket.${it.text("progress")}"))
                } ?: session.deep("findings.ticketPending"),
                leading = NessieRowLeading.Dot(deepSeverityTone(severity)),
                accessory = NessieRowAccessory.Pill(session.deep("severity.$severity"), deepSeverityTone(severity)),
                onClick = { openFinding(finding.id) },
            )
        }
    }
}

@Composable
private fun ReviewCoverage(session: PageSession, coverage: JSONObject?) {
    if (coverage == null) {
        NessieEmptyState(
            session.deep("coverage.empty.title"), message = session.deep("coverage.empty.text"),
            icon = NessieIconName.File,
        )
        return
    }
    val files = coverage.obj("files")
    NessieSectionHeader(session.deep("coverage.files.title"))
    NessiePageMargin { NessieNotice(session.deep("coverage.files.text", "total" to files.optInt("total"))) }
    NessiePageMargin {
        NessieStatGrid {
            listOf("checked", "context", "leftOut").forEach { kind ->
                NessieStatTile(
                    session.deep("coverage.files.$kind"), files.optInt(kind).toString(),
                    caption = session.deep("coverage.files.${kind}Detail"),
                )
            }
        }
    }
    NessieSection(title = session.deep("coverage.rules.title"), footer = session.deep("coverage.rules.text")) {
        coverage.rows("rules").forEach { rule ->
            val problems = rule.optInt("problems")
            NessieListRow(
                rule.text("title"),
                subtitle = session.deep(
                    "coverage.rules.narrow", "checked" to rule.optInt("checked"), "passed" to rule.optInt("passed"),
                    "problems" to problems, "undecided" to rule.optInt("undecided"),
                ),
                leading = NessieRowLeading.Dot(if (problems > 0) NessieTone.Danger else NessieTone.Success),
            )
        }
    }
    NessieSection(title = session.deep("coverage.limits.title")) {
        coverage.words("limits").forEach { NessieListRow(it, titleLines = 6) }
    }
}

@Composable
private fun ReviewList(session: PageSession, reviews: List<JSONObject>) {
    if (reviews.isEmpty()) {
        NessieEmptyState(
            session.deep("reviews.empty.title"), message = session.deep("reviews.empty.text"),
            icon = NessieIconName.Clock,
        )
        return
    }
    NessieSection {
        reviews.forEach { review ->
            val state = review.text("state")
            val found = review.optInt("findings")
            NessieListRow(
                session.copy.date(review.text("startedAt")),
                subtitle = projDetails(review.text("branch"), review.text("commit")),
                meta = if (state == "finished" || found > 0) "${session.deep("reviews.findings")} $found" else null,
                accessory = NessieRowAccessory.Pill(session.deep("reviewState.$state"), deepReviewTone(state)),
            )
        }
    }
}
