package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal class ComplianceScope(val read: ComplianceRead, val actions: ComplianceActions, val current: () -> Boolean) {
    val session get() = read.session
    val rows get() = read.entities.rows
    val initial get() = read.entity.ifEmpty { rows.firstOrNull()?.id.orEmpty() }
    val enabled get() = !actions.busy
    fun send(path: String, input: JSONObject, status: String, method: String = "POST", deadlineError: ((String) -> Unit)? = null) {
        actions.send(read, path, input, status, current, method, deadlineError)
    }
}

@Composable
internal fun FinanceCompliance(session: PageSession) {
    val page = rememberActions()
    val actions = remember(page) { ComplianceActions(page) }
    val tab = session.uri.getQueryParameter("tab") ?: "deadlines"
    val leave = financeLeave()
    val tabs = listOf("deadlines", "registers", "catalogue")
    FinanceScreen(session, session.compliance("title"), page) {
        if (tab !in tabs || session.uri.queryParameterNames.any { it != "tab" && it != "entityId" }) {
            NessieNotice(session.compliance("errors.invalid"))
            return@FinanceScreen
        }
        FinanceRead(session, page, { ComplianceRead.read(session) }, failureKey = ::complianceFailure) { read, current ->
            val desk = ComplianceScope(read, actions, current)
            fun open(next: String, entity: String) {
                if (!current() || !desk.enabled) return
                val query = mutableMapOf("tab" to next)
                if (entity.isNotEmpty()) query["entityId"] = entity
                leave { session.open(clientsQuery("/finance/live/compliance", query)) }
            }
            if (tab != "catalogue") ComplianceControls(desk) { open(tab, it) }
            if (actions.busy) NessieSpinner(label = session.finance("cash.loading"))
            if (actions.notice.isNotEmpty()) NessiePageMargin { NessieNotice(actions.notice) }
            if (tab != "catalogue" && read.failure == null) {
                val values = read.dashboard.obj("summary")
                val fields = listOf("overdue" to "overdueCount", "dueSoon" to "dueWithin30DaysCount",
                    "changes" to "unacknowledgedChangesCount", "monitors" to "activeMonitorsCount")
                val visible = fields.filter { values.optInt(it.second) > 0 }
                if (visible.isNotEmpty()) NessieSection {
                    for ((key, field) in visible) {
                        NessieValueRow(session.compliance("kpis.$key"), values.optInt(field).toString())
                    }
                }
            }
            NessieTabStrip(tab, { open(it, read.entity) }, tabs.map { NessieTab(it, session.compliance("tabs.$it")) })
            when {
                tab == "catalogue" -> ComplianceCatalogue(session, current)
                read.failure != null -> NessieErrorState(session.finance(read.failure), onRetry = page::refresh)
                tab == "registers" -> ComplianceRegisters(desk)
                else -> ComplianceDeadlines(desk)
            }
        }
    }
}

@Composable
private fun ComplianceControls(desk: ComplianceScope, select: (String) -> Unit) {
    val leave = financeLeave()
    val session = desk.session
    val entity = desk.read.entity
    var year by remember { mutableStateOf("2026") }
    val all = session.compliance("allEntities")
    var showing by remember { mutableStateOf(false) }
    val name = desk.rows.firstOrNull { it.id == entity }?.let { it.text("name") + " · " + it.text("countryCode") }
    val title = session.finance("financeHelp.terms.filters") + " · " + session.compliance("actions.entityCalendar")
    NessieSection {
        val detail = if (desk.read.entities.invalid) session.compliance("errors.invalid") else name ?: all
        NessieDisclosure(title, showing, { showing = it }, detail = detail) {
            NessieFormField(session.compliance("fields.entityFilter")) {
                NessieSelect(all, entity, select, listOf(NessieOption("", all)) + desk.rows.map {
                    NessieOption(it.id, it.text("name") + " · " + it.text("countryCode"))
                }, enabled = desk.enabled)
            }
            NessieListRow(session.finance("entities.actions.manage"), accessory = NessieRowAccessory.Chevron, onClick = {
                val path = "/admin/finance?section=entities" + if (entity.isEmpty()) "" else "&entityId=$entity"
                leave { if (desk.current() && desk.enabled) session.open(path) }
            })
            val label = session.compliance("fields.taxYear")
            NessieFormField(label) {
                NessieSelect(label, year, { year = it }, listOf("2025", "2026", "2027").map { NessieOption(it, it) }, enabled = desk.enabled)
            }
            if (entity.isEmpty()) NessieNotice(session.compliance("actions.seedSelectEntityHint"))
            NessieButton(session.compliance("actions.seedYear", "year" to year), {
                if (entity.isNotEmpty()) desk.send("entities/$entity/obligations/seed", JSONObject().put("taxYear", year.toInt()), "seeded")
            }, enabled = desk.enabled && entity.isNotEmpty() && desk.read.failure == null)
        }
    }
}

@Composable
internal fun ComplianceField(
    desk: ComplianceScope, name: String, values: MutableMap<String, String>, required: Boolean = false,
    choices: List<String> = emptyList(), group: String = "",
) {
    val label = desk.session.compliance("fields.$name")
    val value = values[name].orEmpty()
    NessieFormField(label, isRequired = required) {
        if (choices.isEmpty()) {
            NessieTextField(value, { values[name] = it }, label, enabled = desk.enabled)
        } else NessieSelect(label, value, { values[name] = it },
            choices.map { NessieOption(it, desk.session.compliance("$group.$it")) }, enabled = desk.enabled)
    }
}

@Composable
internal fun ComplianceEntityPicker(desk: ComplianceScope, entity: String, change: (String) -> Unit) {
    val label = desk.session.compliance("fields.entity")
    NessieFormField(label, isRequired = true) {
        NessieSelect(label, entity, change,
            desk.rows.map { NessieOption(it.id, it.text("name") + " · " + it.text("countryCode")) }, enabled = desk.enabled)
    }
}
