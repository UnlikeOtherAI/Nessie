package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import works.nessie.ui.*

internal fun timeHours(normal: String, extras: Map<String, String>): JSONObject? {
    val base = financeDecimal(normal.ifBlank { "0" }, 2) ?: return null
    var total = BigDecimal(base)
    val rows = JSONArray()
    for ((kind, value) in extras) {
        val hours = financeDecimal(value.ifBlank { "0" }, 2) ?: return null
        total += BigDecimal(hours)
        if (BigDecimal(hours).signum() > 0) rows.put(JSONObject().put("kind", kind).put("hours", hours))
    }
    if (total > BigDecimal(24) || rows.length() > 12) return null
    return JSONObject().put("normalHours", base).put("extraHours", rows)
}

private data class TimeLeave(
    val effect: String, val days: String, val amount: String, val source: String, val reason: String, val entitlement: String,
) {
    constructor(leave: JSONObject) : this(leave.text("effect"), leave.text("days").ifEmpty { "1" },
        leave.text("amount"), leave.text("source"), leave.text("reason"), leave.text("entitlementDays"))

    fun wire(): JSONObject? {
        val count = financeDecimal(days, 2) ?: return null
        val pay = if (effect == "paid") financeDecimal(amount, 3) ?: return null else "0"
        if (BigDecimal(count).signum() <= 0 || BigDecimal(count) > BigDecimal.ONE ||
            source.trim().length !in 1..64 || reason.trim().length > 64) return null
        val balance = if (entitlement.isBlank()) null else financeDecimal(entitlement, 2) ?: return null
        if (balance != null && BigDecimal(balance) >= BigDecimal(10000)) return null
        return JSONObject().put("effect", effect).put("days", count).put("amount", pay)
            .put("source", source.trim()).put("reason", reason.trim().takeIf { it.isNotEmpty() } ?: JSONObject.NULL)
            .put("entitlementDays", balance ?: JSONObject.NULL)
    }
}

@Composable
private fun TimeField(label: String, value: String, enabled: Boolean, set: (String) -> Unit) {
    NessieFormField(label) { NessieTextField(value, set, label, enabled = enabled) }
}

@Composable
internal fun TimeDayEditor(
    session: PageSession, currency: String, term: JSONObject, date: String, existing: JSONObject?,
    own: Boolean, ready: Boolean, send: (JSONObject) -> Unit,
) {
    val rates = term.optJSONObject("rates")
    val hours = existing?.obj("hours")
    var normal by remember { mutableStateOf(hours?.text("normalHours").orEmpty()) }
    var extra by remember {
        mutableStateOf(hours?.rows("extraHours").orEmpty().associate { it.text("kind") to it.text("hours") })
    }
    var leave by remember { mutableStateOf(TimeLeave(existing?.obj("leave") ?: JSONObject())) }
    val start = remember { Triple(normal, extra, leave) }
    FinanceUnsaved(normal != start.first || leave != start.third ||
        extra.any { (kind, value) -> value != start.second[kind].orEmpty() })
    val rate = session.timeText("rate", "currency" to currency)
    if (rates != null) {
        NessieSection {
            NessieValueRow(rate, rates.text("normal"))
            for (item in rates.rows("extra")) NessieValueRow(item.text("kind"), item.text("rate") + " " + currency)
        }
        TimeField(session.timeText("normal"), normal, ready) { normal = it }
        for (item in rates.rows("extra")) {
            val kind = item.text("kind")
            TimeField(kind, extra[kind].orEmpty(), ready) { extra = extra + (kind to it) }
        }
    } else if (!own) {
        TimeRateEditor(session, term.id, rate, ready, send)
    }
    if (!own) {
        val options = listOf("", "paid", "unpaid").map { NessieOption(it, session.timeText(it.ifEmpty { "noLeave" })) }
        NessieFormField(session.timeText("leave")) {
            NessieSelect(session.timeText("noLeave"), leave.effect, { leave = leave.copy(effect = it) }, options,
                enabled = ready)
        }
        if (leave.effect.isNotEmpty()) {
            TimeField(session.timeText("days"), leave.days, ready) { leave = leave.copy(days = it) }
            if (leave.effect == "paid") TimeField(session.timeText("amount", "currency" to currency), leave.amount,
                ready) { leave = leave.copy(amount = it) }
            TimeField(session.timeText("source"), leave.source, ready) { leave = leave.copy(source = it.take(64)) }
            TimeField(session.timeText("entitlement"), leave.entitlement, ready) { leave = leave.copy(entitlement = it) }
            TimeField(session.timeText("reason"), leave.reason, ready) { leave = leave.copy(reason = it.take(64)) }
        }
    }
    val absent = !own && leave.effect.isNotEmpty()
    val entry = timeHours(normal, extra)
    val absence = if (absent) leave.wire() else null
    val valid = entry != null && (!absent || absence != null)
    if (rates == null && !absent) NessieNotice(session.timeText(if (own) "missingRates" else "missingManagerRates"))
    else {
        if (!valid) NessieNotice(session.finance("cash.invalid"), tone = NessieTone.Warning)
        NessieButton(session.timeText("saveDay"), {
            val body = JSONObject().put("action", if (own) "hours" else "day").put("date", date).put("hours", entry)
            if (!own) body.put("leave", absence ?: JSONObject.NULL)
            send(body)
        }, enabled = ready && valid, fullWidth = true)
    }
}

private data class ExtraRate(val kind: String = "", val rate: String = "")

@Composable
private fun TimeRateEditor(
    session: PageSession, termId: String, label: String, ready: Boolean, send: (JSONObject) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    var normal by remember { mutableStateOf("") }
    val extras = remember { mutableStateListOf<ExtraRate>() }
    FinanceUnsaved(normal.isNotEmpty() || extras.isNotEmpty())
    NessieButton(session.timeText("setRates"), { expanded = !expanded }, enabled = ready, fullWidth = true)
    if (!expanded) return
    TimeField(label, normal, ready) { normal = it }
    extras.forEachIndexed { index, item ->
        TimeField(session.timeText("extraKind"), item.kind, ready) { extras[index] = item.copy(kind = it.take(64)) }
        TimeField(label, item.rate, ready) { extras[index] = item.copy(rate = it) }
        NessieButton(session.timeText("remove"), { extras.removeAt(index) }, enabled = ready)
    }
    NessieButton(session.timeText("addExtra"), { extras.add(ExtraRate()) }, enabled = ready && extras.size < 12)
    val base = financeDecimal(normal, 8)
    val valid = base != null && extras.map { it.kind.trim() }.distinct().size == extras.size &&
        extras.all { it.kind.isNotBlank() && financeDecimal(it.rate, 8) != null }
    NessieButton(session.timeText("saveRates"), {
        val rows = JSONArray()
        extras.forEach { rows.put(JSONObject().put("kind", it.kind.trim()).put("rate", financeDecimal(it.rate, 8))) }
        send(JSONObject().put("action", "rates").put("termId", termId)
            .put("rates", JSONObject().put("normal", base).put("extra", rows)))
    }, enabled = ready && valid, fullWidth = true)
}
