package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** The ticket with the files that can still be linked from it. */
internal suspend fun PageSession.financeEvidenceFiles(ticket: String): Pair<JSONObject, List<JSONObject>> {
    require(financeId(ticket))
    val path = "/api/v1/tasks/" + ticket
    val task = get(path)
    require(task.id == ticket && task.text("organizationId") == route.organization)
    val files = get("$path/attachments").getJSONArray("attachments")
    return task to files.rows().also { rows ->
        require(rows.size == files.length() && rows.all { it.text("taskId") == ticket && financeId(it.id) })
    }.filter {
        !it.optBoolean("removed") && (it.isNull("external") || it.obj("external").text("status") == "stored") &&
            it.text("filename").isNotEmpty()
    }
}

@Composable
internal fun FinanceTicketEvidence(session: PageSession, month: String, current: () -> Boolean) {
    var showing by remember { mutableStateOf(false) }
    var saved by remember { mutableStateOf("") }
    val actions = rememberActions()
    NessiePageMargin {
        NessieDisclosure(session.reportText("linkPeriodEvidence"), showing, {
            if (actions.busy == null) { showing = it; actions.clearError(); saved = "" }
        }) {
            if (showing) FinanceEvidencePicker(session, actions, current) { ticket, file ->
                val data = session.financeRead("cash/reports/month-end/$month/evidence",
                    JSONObject().put("ticketId", ticket).put("attachmentId", file.id))
                require(data.text("attachmentId") == file.id && data.text("month") == month && current())
                showing = false
                saved = file.text("filename")
            }
        }
        if (!showing && saved.isNotEmpty()) {
            NessieNotice(session.finance("cashReports.periodEvidenceSaved", "filename" to saved), tone = NessieTone.Success)
        }
    }
}

/** The ticket a piece of evidence comes from. A ticket with no project opens on its own page. */
@Composable
internal fun FinanceTicketDoorway(session: PageSession, task: JSONObject, current: () -> Boolean) {
    val project = task.text("projectId")
    if (financeId(task.id) && (project.isEmpty() || financeId(project))) {
        val page = if (project.isEmpty()) "/dev/work/" + task.id else "/projects/$project/board?task=" + task.id
        FinanceLink(session.finance("evidence.openSource"), page) {
            if (current()) session.open(it)
        }
    }
}

@Composable
internal fun FinanceEvidencePicker(
    session: PageSession, actions: PageActions, allowed: () -> Boolean, review: Boolean = false,
    link: suspend (String, JSONObject) -> Unit,
) {
    var query by remember { mutableStateOf("") }
    var ticket by remember { mutableStateOf("") }
    val text = query.trim()
    val ready = actions.busy == null
    NessieFormField(session.finance("evidence.chooseTicket"), isRequired = true) {
        NessieTextField(query, { query = it.take(160); ticket = ""; actions.clearError() },
            session.cashText("search"), enabled = ready)
        if (text.length >= 2) key(text) {
            FinanceRead(session, rememberActions(), {
                delay(250)
                val path = clientsQuery("/api/v1/tasks/search", mapOf(
                    "includeArchived" to "true", "limit" to "25", "query" to text))
                val data = session.page(path).getJSONArray("data")
                data.rows().also { rows ->
                    require(rows.size == data.length() && rows.size <= 25 &&
                        rows.all { financeId(it.id) && it.text("organizationId") == session.route.organization })
                }
            }) { rows, valid ->
                if (rows.isEmpty()) NessieNotice(session.finance("evidence.noTickets"))
                else {
                    NessieSelect(session.cashText("choose"), ticket, {
                        if (valid() && allowed()) { ticket = it; actions.clearError() }
                    }, rows.map { NessieOption(it.id, it.text("title").ifEmpty { it.text("purpose") }) }, enabled = ready)
                    if (rows.any { it.id == ticket }) key(ticket) {
                        EvidenceChoices(session, actions, ticket, { allowed() && valid() }, review, link)
                    }
                }
            }
        }
    }
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
}

@Composable
private fun EvidenceChoices(
    session: PageSession, actions: PageActions, ticket: String, allowed: () -> Boolean, review: Boolean,
    link: suspend (String, JSONObject) -> Unit,
) {
    var attachment by remember { mutableStateOf("") }
    var search by remember { mutableStateOf("") }
    var page by remember { mutableIntStateOf(1) }
    FinanceRead(session, rememberActions(), { session.financeEvidenceFiles(ticket) }) { (task, rows), valid ->
        FinanceTicketDoorway(session, task) { allowed() && valid() }
        if (rows.isEmpty()) NessieNotice(session.finance("evidence.noTicketFiles"))
        else {
            val file = rows.firstOrNull { it.id == attachment }
            val found = rows.filter { it.text("filename").contains(search.trim(), ignoreCase = true) }
            NessieTextField(search, { search = it; page = 1; attachment = "" }, session.finance("evidence.search"),
                enabled = actions.busy == null)
            if (found.isEmpty()) NessieNotice(session.finance("evidence.empty"))
            else NessieFormField(session.cashText("original"), isRequired = true) {
                NessieSelect(session.cashText("choose"), attachment, { attachment = it; actions.clearError() },
                    found.drop((page - 1) * 25).take(25).map { NessieOption(it.id, it.text("filename")) },
                    enabled = actions.busy == null)
            }
            if (found.size > 25) NessiePager(page, page * 25 < found.size,
                { page--; attachment = "" }, { page++; attachment = "" })
            if (review) {
                if (file != null) key(file.id) {
                    DraftFileReview(session, actions, ticket, file, { allowed() && valid() && attachment == file.id }, link)
                }
            } else NessieButton(session.finance("evidence.linkFile"), {
                if (file != null && allowed() && valid()) {
                    actions.submit("evidence", session.finance("evidence.selectionFailed")) { link(ticket, file) }
                }
            }, variant = NessieButtonVariant.Primary, fullWidth = true, enabled = file != null && actions.busy == null)
        }
    }
}
