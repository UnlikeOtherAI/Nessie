package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** The most findings one request may name. */
internal const val FINDINGS_PER_REQUEST = 2000

/** Epics named before the rest are only counted. */
private const val EPICS_SHOWN = 5

internal data class ImportResult(val tickets: Int, val epics: Int, val boardPath: String)

/**
 * Makes tickets of these findings. The server makes one batch a request, worst first, so the same body is
 * posted until it says nothing remains; [made] hears how many tickets there are so far.
 */
internal suspend fun importFindings(
    ids: List<String>, body: (JSONArray) -> JSONObject, post: suspend (JSONObject) -> JSONObject,
    made: (Int) -> Unit,
): ImportResult {
    val epics = mutableSetOf<String>()
    var boardPath = ""
    var tickets = 0
    ids.chunked(FINDINGS_PER_REQUEST).forEach { part ->
        val request = body(JSONArray(part))
        var left = Int.MAX_VALUE
        while (left > 0) {
            val batch = post(request)
            val remaining = batch.optInt("remaining")
            // A server that makes no headway would otherwise be asked for ever.
            check(remaining < left) { "The import made no progress." }
            left = remaining
            boardPath = batch.text("boardPath")
            tickets += batch.rows("tickets").size
            batch.rows("epics").forEach { epics.add(it.text("taskId")) }
            made(tickets)
        }
    }
    return ImportResult(tickets, epics.size, boardPath)
}

/**
 * Which epics the tickets go into, seen before anything is made, and which board. When it stops half way,
 * what was made stays and carrying on makes the rest.
 */
@Composable
internal fun ImportSheet(
    session: PageSession, projectId: String, findings: List<FindingSummary>, changed: () -> Unit,
    close: () -> Unit,
) {
    val actions = rememberActions()
    var groupBy by remember { mutableStateOf("severity") }
    var chosenBoard by remember { mutableStateOf("") }
    var made by remember { mutableIntStateOf(0) }
    var result by remember { mutableStateOf<ImportResult?>(null) }
    val boards = readPage("deep-boards:$projectId", 0) {
        session.projRows("/api/v1/tasks/projects/${segment(projectId)}/boards")
            .filter { it.text("managedSourceId").isEmpty() && it.text("archivedAt").isEmpty() }
    }.value

    val total = findings.size
    val words = session.reviewWords
    val epics = findingGroups(findings, groupBy)
    // Nessie uses the project's own default when none is named, so this need not wait for the boards.
    val boardId = chosenBoard.ifEmpty {
        (boards?.firstOrNull { it.optBoolean("isDefault") } ?: boards?.firstOrNull())?.id.orEmpty()
    }
    val noBoard = boards?.isEmpty() == true
    val busy = actions.busy != null

    fun create() {
        val before = made
        val titles = JSONObject()
        epics.forEach { titles.put(it.key, epicTitle(it, words)) }
        val grouping = groupBy
        val board = boardId
        actions.submitRecovering("deep-import", session.deepFailure(session.deep("import.failed"))) {
            try {
                val done = importFindings(
                    findings.map { it.id },
                    body = { part ->
                        val request = JSONObject().put("findingIds", part).put("groupBy", grouping)
                            .put("epicTitles", titles)
                        if (board.isNotEmpty()) request.put("boardId", board)
                        request
                    },
                    post = { session.post("$DEEP_TEST/projects/${segment(projectId)}/findings/import", it) },
                    made = { made = before + it },
                )
                result = done.copy(tickets = before + done.tickets)
            } finally {
                changed()
            }
        }
    }

    val done = result
    NessieSheet(
        if (done == null) session.projCount("deepTest.import.title", total)
        else session.projCount("deepTest.import.doneTitle", done.tickets),
        isPresented = true,
        // Tickets are being made: a stray swipe must not lose sight of how far they got.
        onClose = { if (!busy) close() },
        size = NessieSheetSize.Large,
    ) {
        if (done != null) {
            ImportDone(session, done, close)
            return@NessieSheet
        }
        NessiePageMargin {
            NessieText(session.deep("import.text"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            NessieText(
                projDetails(
                    *severityCounts(findings).map { (severity, count) ->
                        session.deep(
                            "projects.openCount", "count" to count, "severity" to session.deep("severity.$severity"),
                        )
                    }.toTypedArray(),
                ),
                role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle,
            )
        }
        NessieSection(title = session.deep("import.epics")) {
            EPIC_GROUPS.forEach { by ->
                NessieChoiceRow(
                    session.deep("import.by.$by"), isSelected = groupBy == by, onClick = { groupBy = by },
                    enabled = !busy && made == 0,
                )
            }
        }
        if (epics.isEmpty()) {
            NessieNotice(session.deep("import.noEpics"))
        } else {
            NessieSection(
                title = session.projCount("deepTest.import.epicCount", epics.size),
                footer = (epics.size - EPICS_SHOWN).takeIf { it > 0 }
                    ?.let { session.projCount("deepTest.import.moreEpics", it) },
            ) {
                epics.take(EPICS_SHOWN).forEach { group ->
                    NessieListRow(
                        epicTitle(group, words),
                        subtitle = session.projCount("deepTest.import.ticketCount", group.findings.size),
                    )
                }
            }
        }
        if (boards != null && boards.size > 1) {
            NessiePageMargin {
                NessieFormField(session.deep("import.board")) {
                    NessieSelect(
                        session.deep("import.board"), value = boardId, onChange = { chosenBoard = it },
                        options = boards.map { NessieOption(it.id, session.projBoardName(it)) },
                        enabled = !busy && made == 0,
                    )
                }
            }
        }
        if (noBoard) NessieNotice(session.deep("import.noBoard"), tone = NessieTone.Warning)
        if (busy || made > 0) {
            val progress = session.deep("import.progress", "done" to made, "total" to total)
            NessiePageMargin {
                NessieProgressBar(made.toFloat() / total, progress)
                NessieText(progress, role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle)
            }
        }
        actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
        NessiePageMargin {
            NessieButton(
                if (actions.error != null && made > 0) session.deep("import.carryOn")
                else session.projCount("deepTest.triage.createSelected", total),
                onClick = { create() }, variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = busy,
                enabled = !noBoard,
            )
        }
    }
}

@Composable
private fun ImportDone(session: PageSession, done: ImportResult, close: () -> Unit) {
    NessiePageMargin {
        NessieText(
            if (done.epics > 0) session.projCount("deepTest.import.doneInEpics", done.epics)
            else session.deep("import.doneText"),
        )
        NessieButton(
            session.deep("import.openBoard"),
            onClick = {
                close()
                session.open(done.boardPath)
            },
            variant = NessieButtonVariant.Primary, fullWidth = true,
        )
    }
}
