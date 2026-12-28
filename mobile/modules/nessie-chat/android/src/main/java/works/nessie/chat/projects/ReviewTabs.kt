package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

/** The names of file formats, the same in every language. */
internal val REPORT_FORMATS = linkedMapOf("pdf" to "PDF", "html" to "HTML", "markdown" to "Markdown", "json" to "JSON")

@Composable
internal fun ReviewCoverage(session: PageSession, coverage: JSONObject?) {
    if (coverage == null) {
        NessieEmptyState(
            session.deep("coverage.empty.title"), message = session.deep("coverage.empty.text"),
            icon = NessieIconName.File,
        )
        return
    }
    coverage.optJSONObject("files")?.let { files ->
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
    val limits = coverage.words("limits")
    if (limits.isNotEmpty()) {
        NessieSection(title = session.deep("coverage.limits.title")) {
            limits.forEach { NessieListRow(it, titleLines = 6) }
        }
    }
}

/** Every review of the project's repository, newest first. A row shows its findings. */
@Composable
internal fun ReviewList(
    session: PageSession, reviews: List<JSONObject>, current: String, latest: String, security: Boolean,
    commands: ReviewCommands,
) {
    if (reviews.isEmpty()) {
        NessieEmptyState(
            session.deep("reviews.empty.title"), message = session.deep("reviews.empty.text"),
            icon = NessieIconName.Clock,
        )
        return
    }
    val show = commands.showReview
    NessieSection {
        reviews.forEach { review ->
            val state = review.text("state")
            val paused = review.optBoolean("paused")
            val found = review.optInt("findings")
            val shown = show != null && review.id == current
            val tracks = if (!security) emptyList() else
                review.words("tracks").ifEmpty { review.rows("parts").map { it.text("kind") } }
            NessieListRow(
                session.copy.date(review.text("startedAt")),
                subtitle = projDetails(
                    review.text("branch"), review.text("commit"),
                    *tracks.map { session.deep("tracks.$it.label") }.toTypedArray(),
                ),
                meta = projDetails(
                    if (shown) session.deep("reviews.shown") else "",
                    if (state == "finished" || found > 0) "${session.deep("reviews.findings")} $found" else "",
                ).ifEmpty { null },
                accessory = NessieRowAccessory.Pill(
                    session.reviewStateLabel(state, paused), reviewStateTone(state, paused),
                ),
                isSelected = shown,
                onClick = show?.let { go -> { go(if (review.id == latest) "" else review.id) } },
            )
        }
    }
}

/** Its format, and the one kind of review it is about when it is not about all of them. */
internal fun PageSession.reportTitle(report: JSONObject): String {
    val track = report.text("track")
    val format = report.text("format")
    return projDetails(REPORT_FORMATS[format] ?: format, if (track.isEmpty()) "" else deep("tracks.$track.label"))
}

/** The review's reports, and the way to ask for another. A ready one opens. */
@Composable
internal fun ReportList(session: PageSession, reports: List<JSONObject>, commands: ReviewCommands) {
    val generate = commands.generateReport
    if (generate != null) {
        NessiePageMargin {
            NessieButton(
                session.deep("reports.generate"), onClick = generate, variant = NessieButtonVariant.Primary,
                fullWidth = true,
            )
        }
    }
    if (reports.isEmpty()) {
        NessieEmptyState(
            session.deep("reports.empty.title"),
            message = if (generate == null) null else session.deep("reports.empty.text"), icon = NessieIconName.File,
        )
        return
    }
    NessieSection {
        reports.forEach { report ->
            val status = report.text("status")
            val tone = when (status) {
                "ready" -> NessieTone.Success
                "failed" -> NessieTone.Danger
                else -> NessieTone.Info
            }
            val open = commands.openReport?.takeIf { status == "ready" }
            NessieListRow(
                session.reportTitle(report),
                subtitle = session.copy.date(report.text("createdAt")),
                leading = NessieRowLeading.Icon(NessieIconName.File),
                accessory = NessieRowAccessory.Pill(session.deep("reports.state.$status"), tone),
                onClick = open?.let { go -> { go(report) } },
            )
        }
    }
}
