package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.time.LocalDate
import java.time.Month
import java.time.format.TextStyle

private const val PREFERENCES = "cash/preferences"
private val zones = listOf("UTC", "Europe/London", "Europe/Prague")
private fun PageSession.rate(key: String, vararg args: Pair<String, Any?>) = finance("reporting.$key", *args)

private data class RateSelection(val from: String, val to: String, val date: String) {
    constructor(row: JSONObject) : this(row.text("from"), row.text("to"), row.text("date"))
    constructor(session: PageSession) : this(session.uri.getQueryParameter("rateFrom").orEmpty(),
        session.uri.getQueryParameter("rateTo").orEmpty(), session.uri.getQueryParameter("rateDate").orEmpty())

    val fields get() = mapOf("from" to from, "to" to to, "date" to date).filterValues(String::isNotEmpty)
    val ready get() = from in receiptCurrencies && to in receiptCurrencies && runCatching { LocalDate.parse(date) }.isSuccess

    fun conversion(amount: String): JSONObject? {
        if (!ready) return null
        val value = financeDecimal(amount, recordFinanceScales.getValue(from), signed = true) ?: return null
        return JSONObject().put("money", JSONObject().put("currency", from).put("amount", value))
            .put("to", to).put("date", date)
    }

    fun command(value: String, source: String, previous: JSONObject): JSONObject? {
        val rate = financeDecimal(value, 12) ?: return null
        if (!ready || from == to || source.trim().length !in 1..240 ||
            rate.substringBefore('.').length > 10 || rate.none { it in '1'..'9' }) return null
        if (previous.length() > 0 && (this != RateSelection(previous) || !financeId(previous.id))) return null
        return JSONObject(fields).put("action", "rate").put("source", source.trim()).put("rate", rate)
            .put("expectedRateId", if (previous.length() == 0) JSONObject.NULL else previous.id)
    }
}

@Composable
internal fun CashReporting(session: PageSession) {
    val actions = rememberActions()
    val selection = RateSelection(session)
    val page = session.uri.getQueryParameter("ratePage")?.toIntOrNull() ?: 1
    var preview by remember { mutableStateOf(selection) }
    var editing by remember { mutableStateOf<JSONObject?>(null) }
    var saved by remember { mutableStateOf("") }
    FinanceScreen(session, session.rate("settings"), actions) {
        FinanceRead(session, actions, {
            session.financeRead(clientsQuery(PREFERENCES, selection.fields + ("page" to page.toString()))).apply {
                val settings = getJSONObject("settings")
                val month = Month.of(settings.getInt("yearStartMonth"))
                val rates = getJSONArray("rates")
                require(getInt("page") == page && get("canEdit") is Boolean && getInt("settingsRevision") >= 0 &&
                    settings.getString("timezone") in zones && settings.getInt("yearStartDay") in 1..month.minLength() &&
                    rates.length() <= 25 && rates.rows().size == rates.length() &&
                    rates.rows().all { financeId(it.obj("record").id) && RateSelection(it.obj("record")).ready })
            }
        }) { data, current ->
            FinanceSettingsTabs(session, "reporting", current)
            if (saved.isNotEmpty()) NessiePageMargin { NessieNotice(session.rate(saved), tone = NessieTone.Success) }
            val record = editing
            val canEdit = data.getBoolean("canEdit")
            if (record != null && canEdit) {
                RateEditor(session, selection, record, current, { editing = null }) {
                    editing = null
                    saved = "rateSaved"
                    actions.refresh()
                }
            } else {
                key(data.getInt("settingsRevision")) {
                    ReportingYear(session, data, current) {
                        saved = "settingsSaved"
                        actions.refresh()
                    }
                }
                NessiePageMargin { NessieNotice(session.rate("exactHelp")) }
                key(preview) { RatePreview(session, preview) }
                val edit: (JSONObject) -> Unit = {
                    if (current()) {
                        saved = ""
                        editing = it
                    }
                }
                if (canEdit) NessiePageMargin {
                    NessieButton(session.rate("add"), { edit(JSONObject()) }, fullWidth = true)
                }
                if (selection.fields.isNotEmpty()) NessiePageMargin {
                    NessieButton(session.rate("showAll"), { if (current()) session.open("/admin/finance?section=reporting") })
                }
                Rates(session, data, page, current, edit) { if (current()) preview = it }
            }
        }
    }
}

@Composable
private fun Rates(
    session: PageSession, data: JSONObject, page: Int, current: () -> Boolean,
    edit: (JSONObject) -> Unit, select: (RateSelection) -> Unit,
) {
    val rows = data.rows("rates")
    if (rows.isEmpty()) NessiePageMargin { NessieNotice(session.rate("empty")) }
    for (row in rows) {
        val record = row.obj("record")
        val pair = RateSelection(record)
        val label = session.rate("selected", "from" to pair.from, "to" to pair.to, "date" to pair.date,
            "version" to record.optInt("revision"))
        NessieSection(title = label) {
            NessieValueRow(session.rate("rate"), record.text("rate"))
            NessieValueRow(session.rate("source"), record.text("source"))
            NessieValueRow(session.rate("status"), session.rate(if (row.optBoolean("current")) "current" else "superseded"))
            NessieListRow(session.rate("useForPreview"), accessory = NessieRowAccessory.Chevron, onClick = { select(pair) })
            if (data.optBoolean("canEdit") && row.optBoolean("current")) {
                NessieListRow(session.rate("correct"), accessory = NessieRowAccessory.Chevron, onClick = { edit(record) })
            }
        }
    }
    fun jump(next: Int) {
        val params = session.uri.queryParameterNames.associateWith { session.uri.getQueryParameter(it).orEmpty() }
        if (current()) session.open(clientsQuery("/admin/finance", params + ("section" to "reporting") + ("ratePage" to next.toString())))
    }
    NessiePageMargin {
        NessiePager(page, page * 25 < data.getInt("total"), { jump(page - 1) }, { jump(page + 1) })
    }
}

@Composable
private fun ReportingYear(session: PageSession, data: JSONObject, current: () -> Boolean, refresh: () -> Unit) {
    val settings = data.obj("settings")
    var currency by remember { mutableStateOf(settings.text("currency")) }
    var zone by remember { mutableStateOf(settings.text("timezone")) }
    var month by remember { mutableIntStateOf(settings.getInt("yearStartMonth")) }
    var day by remember { mutableIntStateOf(settings.getInt("yearStartDay")) }
    var expanded by remember { mutableStateOf(false) }
    FinanceUnsaved(data.optBoolean("canEdit") && (currency != settings.text("currency") ||
        zone != settings.text("timezone") || month != settings.getInt("yearStartMonth") ||
        day != settings.getInt("yearStartDay")))
    fun monthName(m: Int) = Month.of(m).getDisplayName(TextStyle.FULL_STANDALONE, session.copy.locale)
    val empty = session.reportText("originalCurrencies")
    NessiePageMargin {
        NessieDisclosure(session.rate("settings"), expanded, { expanded = it }) {
            if (data.optBoolean("canEdit")) {
                RateChoice(session, "currency", currency, listOf("") + receiptCurrencies, empty) { currency = it }
                RateChoice(session, "timezone", zone, zones) { zone = it }
                NessieFormField(session.rate("yearStartMonth")) {
                    NessieSelect(session.rate("choose"), month.toString(), {
                        month = it.toInt()
                        day = minOf(day, Month.of(month).minLength())
                    }, (1..12).map { NessieOption(it.toString(), monthName(it)) })
                }
                NessieFormField(session.rate("yearStartDay")) {
                    NessieSelect(session.rate("choose"), day.toString(), { day = it.toInt() },
                        (1..Month.of(month).minLength()).map { NessieOption(it.toString(), it.toString()) })
                }
                NessieNotice(session.rate("yearHelp"))
                val values = JSONObject().put("currency", if (currency.isEmpty()) JSONObject.NULL else currency)
                    .put("timezone", zone).put("yearStartMonth", month).put("yearStartDay", day)
                val command = JSONObject().put("action", "settings").put("settings", values)
                    .put("expectedRevision", data.getInt("settingsRevision"))
                CashSave(session, session.rate("settingsSubmit"), command, current, PREFERENCES) { refresh() }
            } else {
                NessieValueRow(session.rate("currency"), currency.ifEmpty { empty })
                NessieValueRow(session.rate("timezone"), zone)
                NessieValueRow(session.rate("yearStartMonth"), monthName(month))
                NessieValueRow(session.rate("yearStartDay"), day.toString())
            }
        }
    }
}

@Composable
private fun RateChoice(
    session: PageSession, key: String, value: String, choices: List<String> = receiptCurrencies,
    empty: String = "", change: (String) -> Unit,
) {
    NessieFormField(session.rate(key)) {
        NessieSelect(session.rate("choose"), value, change, choices.map { NessieOption(it, it.ifEmpty { empty }) })
    }
}

@Composable
private fun RatePair(session: PageSession, pair: RateSelection, change: (RateSelection) -> Unit) {
    RateChoice(session, "from", pair.from) { change(pair.copy(from = it)) }
    RateChoice(session, "to", pair.to) { change(pair.copy(to = it)) }
    FinanceDayInput(session, session.rate("date"), pair.date, { change(pair.copy(date = it)) })
}

@Composable
private fun RateEditor(
    session: PageSession, initial: RateSelection, record: JSONObject, current: () -> Boolean,
    cancel: () -> Unit, refresh: () -> Unit,
) {
    val adding = record.length() == 0
    var pair by remember { mutableStateOf(if (adding) initial else RateSelection(record)) }
    var rate by remember { mutableStateOf(record.text("rate")) }
    var source by remember { mutableStateOf(record.text("source")) }
    val start = remember { pair }
    FinanceUnsaved(pair != start || rate != record.text("rate") || source != record.text("source"))
    NessieSection(title = session.rate(if (adding) "add" else "correct")) {
        if (adding) RatePair(session, pair) { pair = it }
        else {
            NessieValueRow(session.rate("pair"), pair.from + " → " + pair.to)
            NessieValueRow(session.rate("date"), pair.date)
        }
        if (pair.ready) NessieNotice(session.rate("direction", "from" to pair.from, "to" to pair.to))
        NessieFormField(session.rate("rate"), isRequired = true) {
            NessieTextField(rate, { rate = it }, session.rate("rate"))
        }
        NessieNotice(session.rate("rateHelp"))
        NessieFormField(session.rate("source"), isRequired = true) {
            NessieTextField(source, { source = it }, session.rate("source"))
        }
        CashSave(session, session.rate("rateSubmit"), pair.command(rate, source, record), current, PREFERENCES) { refresh() }
        NessieButton(session.finance("cancel"), cancel)
    }
}

@Composable
private fun RatePreview(session: PageSession, initial: RateSelection) {
    var pair by remember { mutableStateOf(initial) }
    var amount by remember { mutableStateOf("") }
    var showing by remember(pair, amount) { mutableStateOf(false) }
    NessieSection(title = session.rate("conversion")) {
        RatePair(session, pair) { pair = it }
        NessieFormField(session.rate("amount"), isRequired = true) {
            NessieTextField(amount, { amount = it }, session.rate("amount"))
        }
        val input = pair.conversion(amount)
        NessieButton(session.rate("conversionSubmit"), { showing = true }, fullWidth = true, enabled = input != null)
        if (showing && input != null) {
            FinanceRead(session, rememberActions(), {
                session.financeRead("$PREFERENCES/conversion", input).getJSONObject("conversion")
            }) { value, _ ->
                val rate = value.obj("rate")
                NessieNotice(session.rate(value.text("status"),
                    "amount" to financeAmount(value.obj("money"), session.copy.locale), "rate" to rate.text("rate"),
                    "version" to rate.optInt("revision"), "source" to rate.text("source")))
            }
        }
    }
}
