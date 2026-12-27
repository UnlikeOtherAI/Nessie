package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

/** A report's file: its extension and what it holds. */
private val REPORT_FILES = mapOf(
    "html" to ("html" to "text/html"), "json" to ("json" to "application/json"),
    "markdown" to ("md" to "text/markdown"), "pdf" to ("pdf" to "application/pdf"),
)

/**
 * A report somebody chose: read here, or handed to another app. [path] is the project's, and [reviewId] is
 * named only for a review that is not the latest.
 */
@Composable
internal fun ReportOpener(
    session: PageSession, actions: PageActions, path: String, reviewId: String, report: JSONObject?,
    close: () -> Unit,
) {
    val context = LocalContext.current
    var reading by remember { mutableStateOf<JSONObject?>(null) }
    val query = if (reviewId.isEmpty()) "" else "?reviewId=${segment(reviewId)}"
    fun name(chosen: JSONObject) =
        "deeptest-report-${chosen.id}.${REPORT_FILES[chosen.text("format")]?.first ?: chosen.text("format")}"
    fun source(chosen: JSONObject, way: String) = "$path/reports/${segment(chosen.id)}/$way$query"
    fun hand(chosen: JSONObject, share: Boolean) {
        openAttachment(
            session, context, actions, name(chosen), source(chosen, if (share) "download" else "content"),
            REPORT_FILES[chosen.text("format")]?.second.orEmpty(), share,
        )
    }

    NessieActions(
        report?.let { session.reportTitle(it) }.orEmpty(), isPresented = report != null, onClose = close,
        items = report?.let { chosen ->
            listOf(
                NessieMenuItem(
                    session.deep("reports.view"), icon = NessieIconName.Eye,
                    // A web page is drawn by the browser; the app's own preview would show its source.
                    onClick = { if (chosen.text("format") == "html") hand(chosen, false) else reading = chosen },
                ),
                NessieMenuItem(
                    session.deep("reports.download"), icon = NessieIconName.Download,
                    onClick = { hand(chosen, true) },
                ),
            )
        }.orEmpty(),
    )
    reading?.let { chosen ->
        ScopedAttachmentPreview(
            session, name(chosen), source(chosen, "content"),
            if (chosen.text("format") == "pdf") PreviewKind.Pdf else PreviewKind.Text,
            onClose = { reading = null },
        )
    }
}

/** Asking for another report: its format, and its track where the review has several. */
@Composable
internal fun GenerateReportSheet(
    session: PageSession, tracks: List<String>, actions: PageActions, close: () -> Unit,
    generate: (format: String, track: String) -> Unit,
) {
    var format by remember { mutableStateOf("html") }
    var track by remember { mutableStateOf("") }
    val busy = actions.busy != null
    NessieSheet(
        session.deep("reports.generate"), isPresented = true, onClose = close,
        confirm = NessieSheetAction(
            session.deep("reports.generate"), enabled = !busy, isLoading = busy, onClick = { generate(format, track) },
        ),
    ) {
        actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
        NessieSection(title = session.deep("reports.format")) {
            REPORT_FORMATS.forEach { (value, label) ->
                NessieChoiceRow(label, isSelected = format == value, onClick = { format = value })
            }
        }
        if (tracks.size > 1) {
            NessieSection(title = session.deep("reports.track")) {
                (listOf("") + tracks).forEach { each ->
                    val name = session.deep(if (each.isEmpty()) "reports.allTracks" else "tracks.$each.label")
                    NessieChoiceRow(name, isSelected = track == each, onClick = { track = each })
                }
            }
        }
    }
}
