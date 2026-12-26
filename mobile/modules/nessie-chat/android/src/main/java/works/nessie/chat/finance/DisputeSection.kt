package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun DisputeSection(owner: InvoiceDisputes, current: () -> Boolean) {
    val session = owner.read.session
    val allowed = owner.read.books.allows("invoice", "edit")
    val actions = rememberActions()
    var editing by remember { mutableStateOf<String?>(null) }
    var changed by remember { mutableStateOf(false) }
    NessieSection(title = session.dispute("title")) {
        NessieNotice(session.dispute("coverage"))
        FinanceRead(session, actions, owner::history, failureKey = ::issuedFailure) { history, valid ->
            NessieValueRow(session.dispute("recordedAmount"), financeAmount(history.total, session.copy.locale))
            if (changed) NessieNotice(session.dispute("changed"))
            val selected = editing
            val target = history.rows.firstOrNull { it.dispute.id == selected && it.resolution == null }?.dispute
            val form = @Composable {
                DisputeForm(owner, history, target, { current() && valid() && allowed }) { refresh, stale ->
                    editing = null
                    changed = stale
                    if (refresh) actions.refresh()
                }
            }
            if (allowed && selected != null) {
                if (selected.isEmpty()) form()
                else if (target == null) {
                    NessieNotice(session.dispute("changed"))
                    NessieButton(session.dispute("close"), { editing = null })
                }
            } else if (allowed) NessieButton(session.dispute("record"), {
                if (current() && valid()) { changed = false; editing = "" }
            })
            if (history.rows.isEmpty()) NessieEmptyState(session.dispute("empty"))
            for (row in history.rows) {
                // One row more or less leaves the form that is open where it is.
                key(row.dispute.id) {
                    val item = row.dispute
                    val resolution = row.resolution
                    NessieValueRow(session.dispute("date"), financeDay(item.text("effectiveDate"), session.copy.locale))
                    NessieValueRow(session.dispute("reason"), item.text("reason"))
                    NessieValueRow(session.dispute("reference"), item.obj("evidence").text("reference"))
                    val amount = financeAmount(item, session.copy.locale, row.amount.toPlainString())
                    NessieValueRow(session.dispute("amount"), amount)
                    val status = if (resolution == null) session.dispute("open") else {
                        val date = financeDay(resolution.text("effectiveDate"), session.copy.locale)
                        listOf(session.dispute("resolvedOn", "date" to date), resolution.text("reason"),
                            resolution.obj("evidence").text("reference")).joinToString("\n")
                    }
                    NessieValueRow(session.dispute("status"), status)
                    if (allowed && editing == null && resolution == null) NessieButton(session.dispute("resolve"), {
                        if (current() && valid()) { changed = false; editing = item.id }
                    })
                    // Its form stands where Resolve was pressed.
                    if (allowed && item.id == target?.id) form()
                }
            }
        }
    }
}

@Composable
private fun DisputeForm(
    owner: InvoiceDisputes, history: DisputeHistory, target: JSONObject?, current: () -> Boolean, close: (Boolean, Boolean) -> Unit,
) {
    val session = owner.read.session
    val scope = rememberCoroutineScope()
    var input by remember { mutableStateOf(DisputeInput(history.today)) }
    var pending by remember { mutableStateOf<JSONObject?>(null) }
    var failure by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val start = remember { input }
    FinanceUnsaved(pending == null && input != start)
    val editable = !busy && pending == null
    val parts = remember(owner.invoice.text("evidenceHash"), target?.id) {
        if (target == null) owner.parts() else emptyList()
    }
    val command = pending ?: remember(input, history.coverage.text("throughSequence"), history.today, parts) {
        input.request(owner, history, target, parts)
    }
    fun edit(next: DisputeInput) {
        if (editable) { input = next; failure = "" }
    }
    if (target == null) {
        NessieNotice(session.dispute("amountsHelp"))
        for ((index, part) in parts.withIndex()) NessieFormField(part.label) {
            NessieTextField(input.amounts[index].orEmpty(), {
                edit(input.copy(amounts = input.amounts + (index to it)))
            }, part.label, enabled = editable)
        }
    } else NessieNotice(session.dispute("resolveReason", "reason" to target.text("reason")))
    FinanceDayInput(session, session.dispute("date"), input.date, { edit(input.copy(date = it)) }, true, editable)
    val minDay = target?.text("effectiveDate") ?: owner.firstDay
    NessieNotice(financeDay(minDay, session.copy.locale) + " – " + financeDay(history.today, session.copy.locale))
    if (input.date < minDay || input.date > history.today) NessieNotice(session.dispute("invalidDate"))
    NessieFormField(session.dispute("reason"), isRequired = true) {
        NessieTextArea(input.reason, { edit(input.copy(reason = it)) }, session.dispute("reason"), enabled = editable)
    }
    NessieFormField(session.dispute("reference"), isRequired = true) {
        NessieTextField(input.reference, { edit(input.copy(reference = it)) }, session.dispute("reference"), enabled = editable)
    }
    NessieNotice(session.dispute("referenceHelp"))
    if (failure.isNotEmpty()) NessieNotice(session.dispute(failure))
    if (busy) NessieSpinner(label = session.dispute("saving"))
    val action = if (target == null) "record" else "resolve"
    NessieButton(session.dispute(if (pending == null) action else "retrySave"), {
        if (command != null && !busy && current()) {
            pending = command
            busy = true
            failure = ""
            scope.launch {
                try {
                    owner.submit(command, current)
                    if (current()) close(true, false)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (error: Exception) {
                    if (current()) {
                        failure = owner.failure(error)
                        if (failure != "unconfirmed") pending = null
                        if (failure == "changed") close(true, true)
                    }
                } finally { busy = false }
            }
        }
    }, variant = NessieButtonVariant.Primary, enabled = !busy && command != null)
    NessieButton(if (pending == null) session.draftText("cancel") else session.dispute("checkHistory"),
        { close(pending != null, false) }, enabled = !busy)
}
