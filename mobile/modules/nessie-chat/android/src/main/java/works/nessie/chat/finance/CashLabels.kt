package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun CashLabels(session: PageSession) {
    val actions = rememberActions()
    var selected by remember { mutableStateOf("") }
    var group by remember { mutableStateOf("") }
    fun reset() { selected = ""; group = "" }
    fun refresh() { reset(); actions.refresh() }
    FinanceScreen(session, session.finance("bankSettings.tabs.labels"), actions) {
        FinanceRead(session, actions, {
            session.financeRead("cash/labels").apply {
                val labels = getJSONArray("labels")
                require(get("write") is Boolean && labels.rows().map { it.id }.distinct().size == labels.length() &&
                    labels.rows().all { financeId(it.id) && it.getInt("revision") > 0 })
            }
        }) { data, current ->
            FinanceSettingsTabs(session, "labels", current)
            val rows = data.rows("labels")
            val write = data.getBoolean("write")
            if (write && group.isNotEmpty()) {
                val row = rows.singleOrNull { it.id == selected }
                if (selected.isEmpty() || row != null) CashLabelEdit(session, group, row, current, ::reset, ::refresh)
                else NessieErrorState(session.cashLabel("labelConflict"), onRetry = ::refresh)
            } else {
                for (kind in listOf("category", "tag")) {
                    val labels = rows.filter { it.text("group") == kind }
                    val category = kind == "category"
                    NessieSection(title = session.cashLabel(if (category) "categories" else "tags")) {
                        if (write) NessieListRow(session.cashLabel(if (category) "addCategory" else "addTag"),
                            accessory = NessieRowAccessory.Chevron, onClick = { if (current()) group = kind })
                        if (labels.isEmpty()) NessieNotice(session.cashLabel(if (category) "noCategories" else "noTags"))
                        for (label in labels) {
                            val subtitle = if (category) session.cashLabel(label.text("kind")) else null
                            NessieListRow(session.cashLabelName(label), subtitle = subtitle, accessory = NessieRowAccessory.Chevron,
                                onClick = {
                                    if (current()) {
                                        if (write) { selected = label.id; group = kind }
                                        else session.open(CASH_ROOT + "transactions?" + kind + "Id=" + label.id)
                                    }
                                })
                        }
                    }
                }
                if (write && rows.isNotEmpty()) NessiePageMargin { NessieNotice(session.cashLabel("archiveHelp")) }
            }
        }
    }
}

@Composable
private fun CashLabelEdit(
    session: PageSession, group: String, row: JSONObject?, current: () -> Boolean, cancel: () -> Unit, refresh: () -> Unit,
) {
    val initial = remember { row?.optInt("revision") }
    var name by remember { mutableStateOf(row?.text("name").orEmpty()) }
    var kind by remember { mutableStateOf("expense") }
    var confirm by remember { mutableStateOf(false) }
    FinanceUnsaved(if (row == null) name.isNotEmpty() || kind != "expense" else name != row.text("name"))
    val leave = financeLeave()
    NessiePageMargin {
        if (row != null) NessieButton(session.cashLabel("viewTransactions", "name" to row.text("name")), {
            leave { if (current()) session.open(CASH_ROOT + "transactions?" + group + "Id=" + row.id) }
        })
        if (initial != row?.optInt("revision")) {
            NessieNotice(session.cashLabel("labelConflict"), tone = NessieTone.Warning)
            NessieButton(session.cashLabel("reload"), refresh)
        } else if (confirm && row != null) {
            val action = if (row.getBoolean("archived")) "restore" else "archive"
            val command = JSONObject().put("action", action).put("id", row.id).put("expectedRevision", initial)
            NessieNotice(session.cashLabel("archiveHelp"))
            CashSave(session, session.cashLabel(action + "Named", "name" to row.text("name")),
                command, current, "cash/labels") { refresh() }
        } else {
            val trimmed = name.trim()
            val valid = trimmed.length in 1..100 && trimmed.none(Char::isISOControl)
            NessieFormField(session.cashText("name"), isRequired = true) {
                NessieTextField(name, { name = it }, session.cashText("name"))
            }
            if (name.isNotEmpty() && !valid) NessieNotice(session.cashLabel("checkName"), tone = NessieTone.Warning)
            if (group == "category" && row == null) NessieFormField(session.cashLabel("kind"), isRequired = true) {
                NessieSelect(session.cashText("choose"), kind, { kind = it },
                    listOf("expense", "income", "transferFee").map { NessieOption(it, session.cashLabel(it)) })
            }
            val command = JSONObject().put("name", trimmed)
            if (row == null) {
                command.put("action", "create").put("group", group)
                if (group == "category") command.put("kind", kind)
            } else command.put("action", "rename").put("id", row.id).put("expectedRevision", initial)
            CashSave(session, session.cashLabel("saveName"), command.takeIf { valid }, current, "cash/labels") { refresh() }
            if (row != null) NessieButton(session.cashLabel(if (row.getBoolean("archived")) "restore" else "archive"),
                { confirm = true })
        }
        NessieButton(session.finance("cancel"), cancel)
    }
}
