package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate
import java.time.ZoneId

private fun activePayBatches(run: JSONObject): Map<String, JSONObject> = buildMap {
    for (batch in run.obj("payments").rows("batches")) {
        if (!batch.optBoolean("undone")) for (id in batch.cardStrings("entryIds")) put(id, batch)
    }
}

internal fun PageSession.paySummary(run: JSONObject): String {
    val due = run.rows("entries").filter { payDirection(it) != "paymentNone" }
    if (due.isEmpty()) return payroll("paymentNone")
    val active = activePayBatches(run)
    val count = due.count { it.id in active }
    val days = active.values.map { it.text("paidOn") }.distinct()
    if (count == due.size) {
        if (days.size == 1) return payroll("paymentMarked", "date" to financeDay(days.single(), copy.locale))
        return payroll("paymentPaid")
    }
    return payroll("paymentProgress", "count" to count, "total" to due.size)
}

@Composable
internal fun PayrollPayments(scope: PayrollScope) {
    if (!scope.finished) {
        NessieNotice(scope.label("paymentsProvisional"))
        return
    }
    val run = scope.run
    val payments = run.obj("payments")
    val canMark = !payments.isNull("version") && scope.book.allows("markPaid")
    val entries = run.rows("entries")
    val active = activePayBatches(run)
    val eligible = entries.filter { payDirection(it) != "paymentNone" && it.id !in active }
    val positive = eligible.filter { payDirection(it) == "paymentDue" }
    var selected by remember { mutableStateOf(emptySet<String>()) }
    var version by remember { mutableStateOf<Int?>(null) }
    var expanded by remember { mutableStateOf("") }
    val choosing = canMark && version == payments.optInt("version")
    fun close() { version = null; selected = emptySet() }
    FinanceUnsaved(choosing && selected.isNotEmpty() && selected != positive.ifEmpty { eligible }.map { it.id }.toSet())
    NessieSection(title = scope.label("payments")) {
        NessieNotice(scope.label("paymentsHelp"))
        NessieNotice(scope.session.paySummary(run))
        if (canMark && version == null && eligible.isNotEmpty()) {
            NessieButton(scope.label(if (positive.isEmpty()) "markRecovered" else "markPaid"), {
                selected = positive.ifEmpty { eligible }.map { it.id }.toSet()
                version = payments.getInt("version")
            }, enabled = scope.ready, variant = NessieButtonVariant.Primary)
        }
        if (entries.isEmpty()) NessieEmptyState(scope.label("noEntries"))
    }
    for (row in entries) key(row.id) {
        val direction = payDirection(row)
        val batch = active[row.id]
        val paid = if (direction == "paymentRecovery") "paymentRecovered" else "paymentMarked"
        val status = if (batch == null) scope.label(direction) else scope.session.payroll(paid,
            "date" to financeDay(batch.text("paidOn"), scope.session.copy.locale))
        NessieSection {
            if (choosing && batch == null && direction != "paymentNone") {
                NessieSwitchRow(scope.session.payroll("paymentSelectPerson", "number" to payName(row)), row.id in selected, {
                    if (scope.ready) selected = if (it) selected + row.id else selected - row.id
                }, isBusy = !scope.ready)
            }
            NessieListRow(payName(row), subtitle = status, accessory = NessieRowAccessory.Chevron,
                onClick = { expanded = if (expanded == row.id) "" else row.id })
            NessieValueRow(scope.label("net"), scope.money(row.text("net")))
            if (expanded == row.id) {
                NessieValueRow(scope.label("source"), row.text("sourceReference"))
                if (batch != null) BatchDetails(scope, batch)
            }
        }
    }
    NessieNotice(scope.label("paymentAuthorityHelp"))
    if (version != null) NessieSection {
        if (choosing) PaidForm(scope, eligible.filter { it.id in selected }, ::close)
        else NessieNotice(scope.label("changed"))
        NessieButton(scope.label("cancel"), ::close, enabled = scope.ready)
    }
    PayrollPaymentHistory(scope, allowUndo = true)
}

@Composable
private fun PaidForm(scope: PayrollScope, rows: List<JSONObject>, close: () -> Unit) {
    val session = scope.session
    val payments = scope.run.obj("payments")
    val zone = ZoneId.of(payments.text("reportingTimezone").ifEmpty { "UTC" })
    val today = LocalDate.now(zone).toString()
    var date by remember { mutableStateOf(today) }
    var account by remember { mutableStateOf("") }
    var reference by remember { mutableStateOf("") }
    FinanceUnsaved(account.isNotEmpty() || reference.isNotEmpty() || date != today)
    val ready = scope.ready && rows.isNotEmpty() && date.isNotEmpty() && date <= today &&
        validSetupText(account) && validSetupText(reference, required = false)
    NessieNotice(session.payroll("paymentConfirmCount", "count" to rows.size))
    FinanceDayInput(session, scope.label("paymentDate"), date, { date = it }, enabled = scope.ready)
    scope.PayField("paymentFrom", account) { account = it }
    scope.PayField("paymentReference", reference, required = false) { reference = it }
    NessieNotice(scope.label("paymentReferenceHelp"))
    for (direction in listOf("paymentDue", "paymentRecovery")) {
        val group = rows.filter { payDirection(it) == direction }
        if (group.isEmpty()) continue
        val total = group.sumOf { payrollAmount(it.text("net")) }.abs()
        val formatted = scope.money(total.toPlainString())
        NessieValueRow(scope.label(direction), formatted)
        if (ready) {
            val title = if (direction == "paymentDue") "paymentConfirmPaid" else "paymentConfirmRecovery"
            NessieNotice(session.payroll(title, "count" to group.size, "amount" to formatted,
                "date" to financeDay(date, session.copy.locale), "account" to account.trim()))
        }
    }
    NessieButton(scope.label("paymentSave"), {
        if (ready) {
            val command = scope.target("markPaid").put("paymentVersion", payments.getInt("version"))
                .put("entryIds", JSONArray(rows.map { it.id })).put("paidOn", date).put("paidFrom", account.trim())
            if (reference.isNotBlank()) command.put("reference", reference.trim())
            scope.save(command) { close() }
        }
    }, enabled = ready, variant = NessieButtonVariant.Primary)
}

@Composable
private fun BatchDetails(scope: PayrollScope, row: JSONObject) {
    if (!row.isNull("paidFrom")) NessieValueRow(scope.label("paymentFrom"), row.text("paidFrom"))
    if (!row.isNull("reference")) NessieValueRow(scope.label("paymentReference"), row.text("reference"))
    for (event in listOf("recorded", "undone")) {
        if (row.isNull(event + "At")) continue
        val name = row.text(event + "By").ifEmpty { scope.label("paymentStaff") }
        val key = if (event == "recorded") "paymentRecordedBy" else "paymentUndoneBy"
        NessieNotice(scope.session.payroll(key, "name" to name, "date" to scope.session.copy.date(row.text(event + "At"))))
    }
}

@Composable
internal fun PayrollPaymentHistory(scope: PayrollScope, allowUndo: Boolean) {
    val data = scope.run.obj("payments")
    if (data.isNull("version")) return
    var batch by remember { mutableStateOf("") }
    var version by remember { mutableIntStateOf(0) }
    var reason by remember { mutableStateOf("") }
    FinanceUnsaved(reason.isNotEmpty())
    val session = scope.session
    for (row in data.rows("batches")) key(row.id) {
        NessieSection(title = scope.label("paymentHistory")) {
            val date = financeDay(row.text("paidOn"), session.copy.locale)
            val count = row.cardStrings("entryIds").size
            NessieValueRow(scope.label("paymentDate"), date)
            BatchDetails(scope, row)
            if (row.optBoolean("undone")) {
                NessieValueRow(scope.label("paymentUndone"), row.text("undoReason"))
            } else {
                NessieNotice(session.payroll("paymentConfirmCount", "count" to count))
                if (allowUndo && scope.finished && scope.book.allows("undoPayment")) {
                    if (batch == row.id) {
                        if (version == data.getInt("version")) {
                            NessieNotice(session.payroll("paymentUndoHelp", "count" to count, "date" to date))
                            scope.PayField("paymentUndoReason", reason) { reason = it }
                            NessieButton(scope.label("paymentUndo"), {
                                val command = scope.target("undoPayment").put("batchId", row.id)
                                    .put("paymentVersion", version).put("reason", reason.trim())
                                scope.save(command) { batch = "" }
                            }, enabled = scope.ready && validSetupText(reason, 250))
                        } else NessieNotice(scope.label("changed"))
                        NessieButton(scope.label("cancel"), { batch = "" }, enabled = scope.ready)
                    } else {
                        NessieButton(scope.label("paymentUndo"), {
                            batch = row.id
                            version = data.getInt("version")
                            reason = ""
                        }, enabled = scope.ready)
                    }
                }
            }
        }
    }
}
