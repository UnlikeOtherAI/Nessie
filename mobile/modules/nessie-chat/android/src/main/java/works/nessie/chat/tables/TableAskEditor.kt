package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import works.nessie.ui.*

private enum class TableAskPhase { IDLE, WORKING, DRAFTED, CANNOT, UNAVAILABLE, FAILED }

/** The inside of Ask a question (`AskPanel`). The server drafts a query from the words; the person
 * reads what it will do, then runs it. Nothing here touches the list until Run. A count or a total
 * with no grouping answers in the sheet. */
@Composable
internal fun TableAskEditor(
    session: PageSession,
    model: TablePageModel,
    /** Opens the bar's sheet a person builds the question in by hand. */
    buildByHand: () -> Unit,
    /** Opens the same sheet on the drafted query's filter. */
    changeIt: (TableQueryDocument) -> Unit,
    /** Export the rows an answer counted. */
    exportRows: (TableExportTarget) -> Unit,
    onClose: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var text by remember { mutableStateOf("") }
    var phase by remember { mutableStateOf(TableAskPhase.IDLE) }
    // What Run will run: the query the model drafted.
    var plan by remember { mutableStateOf<TableQueryDocument?>(null) }
    // Why the model could not answer, or why the request failed.
    var reason by remember { mutableStateOf<String?>(null) }
    // The answer a count or a total left in the sheet, with the query it counted.
    var answer by remember { mutableStateOf<List<String>>(emptyList()) }
    var counted by remember { mutableStateOf<TableQueryDocument?>(null) }
    var countedRows by remember { mutableStateOf<Int?>(null) }
    val question = text.trim()

    fun fail(error: Exception) {
        reason = session.tablesFailure(error)
        phase = TableAskPhase.FAILED
    }

    // Plain language in, a query document out; nothing is run.
    suspend fun ask() {
        if (question.isEmpty()) return
        phase = TableAskPhase.WORKING
        answer = emptyList()
        counted = null
        try {
            when (val draft = session.tableQueryDraft(model.tableId, question)) {
                is TableQueryDraft.Drafted -> {
                    plan = draft.query
                    phase = TableAskPhase.DRAFTED
                }
                is TableQueryDraft.Cannot -> {
                    reason = draft.reason
                    phase = TableAskPhase.CANNOT
                }
                TableQueryDraft.Unavailable -> phase = TableAskPhase.UNAVAILABLE
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            fail(error)
        }
    }

    // Run: a count or a total answers here; anything else is what the list shows.
    suspend fun run(query: TableQueryDocument) {
        if (!tablesAnswersInPanel(query)) {
            model.parts = tablePartsFromQuery(query, model.parts.hidden)
            onClose()
            return
        }
        try {
            val result = session.tableQuery(model.tableId, query)
            val group = (result as? TableQueryResult.Aggregate)?.groups?.firstOrNull()
            answer = if (group != null) session.tablesAnswerLines(query, group, model.fields)
            else listOf(session.tablesCount("query.answer.count", 0, "formatted" to "0"))
            countedRows = if (group != null) answeredRows(query, group) else 0
            counted = query
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            fail(error)
        }
    }

    TableStack {
        NessieFormField(session.tables("query.ask.question"), isRequired = true) {
            NessieTextArea(
                text,
                { next ->
                    text = next
                    // Editing the question brings back the unasked state.
                    phase = TableAskPhase.IDLE
                    answer = emptyList()
                    counted = null
                },
                session.tables("query.ask.placeholder"), minLines = 3, maxLines = 6,
            )
        }
        if (phase == TableAskPhase.WORKING) {
            NessieSpinner(label = session.tables("query.ask.working"))
        } else {
            NessieButton(
                session.tables("query.ask.ask"), onClick = { scope.launch { ask() } },
                icon = NessieIconName.Sparkles, variant = NessieButtonVariant.Primary,
                enabled = question.isNotEmpty(),
            )
        }
        val drafted = plan
        @Composable
        fun change(query: TableQueryDocument) =
            NessieButton(session.tables("query.ask.changeIt"), onClick = { changeIt(query) })
        @Composable
        fun byHand() = NessieButton(session.tables("query.ask.buildByHand"), onClick = buildByHand)
        when {
            answer.isNotEmpty() -> {
                answer.forEach { NessieText(it) }
                NessieButtonRow {
                    counted?.let { query ->
                        NessieButton(
                            session.tables("transfer.export.theseRows"),
                            onClick = { exportRows(TableExportTarget.Answer(query, countedRows)) },
                        )
                    }
                    NessieButton(
                        session.tables("query.ask.showRows"),
                        onClick = {
                            // The rows a count counted: its filter and its search, and nothing else.
                            counted?.let {
                                model.parts = TableQueryParts(
                                    filter = it.filter, hidden = model.parts.hidden, search = it.search ?: "",
                                )
                                onClose()
                            }
                        },
                    )
                    counted?.let { change(it) }
                }
            }
            phase == TableAskPhase.DRAFTED && drafted != null -> {
                session.tablesReadBack(drafted, model.fields).forEach { NessieText(it) }
                NessieButtonRow {
                    NessieButton(
                        session.tables("query.ask.run"), onClick = { scope.launch { run(drafted) } },
                        variant = NessieButtonVariant.Primary,
                    )
                    change(drafted)
                    byHand()
                }
            }
            phase == TableAskPhase.CANNOT -> {
                NessieText(reason.orEmpty())
                byHand()
            }
            phase == TableAskPhase.UNAVAILABLE -> {
                NessieText(session.tables("query.ask.unavailable"), color = NessieColorRole.InkMuted)
                byHand()
            }
            phase == TableAskPhase.FAILED -> NessieErrorState(
                reason ?: session.tables("refusals.generic"), layout = NessieStateLayout.Inline,
                onRetry = { scope.launch { ask() } },
            )
        }
    }
}

/** How many rows a count counted; null when the answer is a figure of another kind (`answeredCount`). */
private fun answeredRows(query: TableQueryDocument, group: Map<String, TableCell>): Int? {
    val metric = (query as? TableQueryDocument.Aggregate)?.query?.metrics?.firstOrNull() ?: return null
    if (metric.operation != "count") return null
    return group[metric.id]?.figure?.toInt()
}
