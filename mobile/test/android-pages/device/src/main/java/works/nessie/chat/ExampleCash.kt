package works.nessie.chat

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Exercise account lifecycle and currency handling without touching a real cash book. */
internal class ExampleCash {
    val book = ExampleReceipt()
    val bank = ExampleBank()
    private val plans = ExamplePlans()
    private val primary = "fe4f0882-19c1-4738-b67b-85f41d8df721"
    private val accounts = mutableListOf(
        account(primary, "Trading", "GBP", "1542.09"),
        account("77ebda0b-9989-4286-9efd-6673464f162f", "Euro", "EUR", "-15.50"),
    )
    private val receipts = listOf("Train", "Lunch", "Taxi").mapIndexed { index, name ->
        account(if (index == 0) SAMPLE_RECEIPT else UUID.randomUUID().toString(), name, "GBP", listOf("23.40", "9.15", "18.00")[index])
            .put("receiptStatus", if (index == 2) "posted" else "unposted")
    }
    private val entry = "4917d146-eda0-43bd-96f7-83f57ef98d94"
    private val labels = listOf("Fares", "Travel", "Client visit").mapIndexed { index, title ->
        JSONObject().put("id", UUID.randomUUID().toString()).put("name", title).put("revision", 1)
            .put("archived", false).put("group", if (index < 2) "category" else "tag")
            .apply { if (index < 2) put("kind", "expense") }
    }.toMutableList()
    private var linked: String? = null
    private var revision = 0
    private var current: JSONObject? = null
    private val history = mutableListOf<JSONObject>()
    private val outcomes = mutableMapOf<String, String>()
    private fun account(id: String, name: String, currency: String, amount: String) =
        JSONObject().put("id", id).put("title", name).put("currency", currency)
            .put("amount", amount).put("opening", amount).put("date", "2026-11-01").put("archived", false)

    fun answer(path: String, body: String?, data: JSONObject) {
        if (body != null) {
            val request = JSONObject(body)
            val key = request.getString("key")
            check(financeId(key))
            val id = outcomes.getOrPut(key) { save(request.getJSONObject("command")) }
            data.put("key", key).put("resultId", id)
            return
        }
        val uri = Uri.parse(path)
        val area = uri.getQueryParameter("area")
        val selected = uri.getQueryParameter("accountId")
        val status = uri.getQueryParameter("receiptStatus")
        val search = uri.getQueryParameter("search").orEmpty()
        val rows = when (area) {
            "reconciliation" -> bank.rows(uri)
            "suppliers" -> listOf(JSONObject().put("id", SAMPLE_SUPPLIER).put("title", "Rail").put("reference", "R-115"))
            "templates", "schedules" -> plans.rows(area, uri, data)
            "accounts" -> accounts.filter { uri.getQueryParameter("activeOnly") != "true" || !it.getBoolean("archived") }
            "receipts" -> receipts.filter { status == null || it.text("receiptStatus") == (if (status == "auto") "unposted" else status) }
            "transactions" -> if (selected == null || selected == primary) listOf(
                plans.lastEntry ?: account(entry, "Train", "GBP", "-23.40")
                    .put("accountId", primary).put("account", "Trading").put("matched", false).put("kind", "entry")
                    .put("canReverse", linked == null).put("receiptId", linked),
            ) else emptyList()
            else -> emptyList()
        }.filter { it.text("title").contains(search, true) }
        data.put("area", area).put("page", 1).put("read", true).put("write", true).put("reconcile", true)
            .put("preferredCurrency", "GBP").put("rows", JSONArray(rows)).put("total", rows.size)
        if (selected != null) data.put("selectedAccount", accounts.single { it.id == selected })
        uri.getQueryParameter("entryId")?.let { chosen -> data.put("selectedEntry", rows.single { it.id == chosen }) }
        if (status == "auto") data.put("selectedReceiptStatus", "unposted")
    }

    private var year = JSONObject().put("currency", "GBP").put("timezone", "Europe/London")
        .put("yearStartMonth", 4).put("yearStartDay", 6)
    private var yearRevision = 1
    private val rates = mutableListOf(JSONObject().put("from", "GBP").put("to", "EUR")
        .put("date", "2026-11-02").put("rate", "1.15").put("source", "Sample bank").put("revision", 1)
        .put("id", UUID.randomUUID().toString()))
    fun preferences(path: String, body: String?, data: JSONObject) {
        if (body == null) {
            data.put("settings", year).put("settingsRevision", yearRevision).put("canEdit", true)
                .put("page", 1).put("total", rates.size).put("rates", JSONArray(rates.mapIndexed { index, row ->
                    JSONObject().put("record", row).put("current", index == 0)
                }))
            return
        }
        val request = JSONObject(body)
        if (path.endsWith("/conversion")) {
            val money = request.getJSONObject("money")
            val rate = rates.first()
            val preview = JSONObject()
            if (request.text("to") == money.text("currency")) preview.put("status", "same_currency").put("money", money)
            else if (rate.text("from") == money.text("currency") && rate.text("to") == request.text("to") &&
                rate.text("date") == request.text("date")) {
                val value = money.text("amount").toBigDecimal() * rate.text("rate").toBigDecimal()
                preview.put("status", "converted").put("rate", rate).put("money", JSONObject()
                    .put("currency", request.text("to")).put("amount", value.toPlainString()))
            } else preview.put("status", "missing_rate")
            data.put("conversion", preview)
            return
        }
        val command = request.getJSONObject("command")
        val result = UUID.randomUUID().toString()
        if (command.text("action") == "settings") {
            check(command.getInt("expectedRevision") == yearRevision)
            year = command.getJSONObject("settings")
            yearRevision++
        } else {
            check(command.text("expectedRateId") == rates.first().id)
            rates.add(0, command.put("revision", rates.size + 1).put("id", result))
        }
        data.put("key", request.getString("key")).put("resultId", result)
    }

    private var frozen: JSONObject? = null
    fun report(path: String, body: String?, data: JSONObject) {
        if (body != null) {
            val request = JSONObject(body)
            val period = request.getJSONObject("command")
            check(!period.has("flow") && !period.has("sourceCurrency") && !period.has("page"))
            val id = UUID.randomUUID().toString()
            frozen = JSONObject().put("id", id).put("savedAt", wireTime(java.util.Date()))
            data.put("key", request.getString("key")).put("resultId", id)
            return
        }
        val uri = Uri.parse(path)
        val period = JSONObject()
        for (key in listOf("since", "until", "currency")) period.put(key, uri.getQueryParameter(key))
        val rows = JSONArray()
        val totals = JSONArray()
        val start = period.text("since")
        val end = period.text("until")
        val present = "2026-11-02" in start..end
        val missing = present && period.has("currency") && period.text("currency") != "GBP"
        fun total(currency: String, amount: String) = JSONObject().put("currency", currency)
            .put("incoming", "0.00").put("outgoing", amount).put("net", "-$amount")
        if (present) {
            totals.put(total("GBP", "23.40"))
            if ((uri.getQueryParameter("flow") ?: "payments") == "payments" &&
                (uri.getQueryParameter("sourceCurrency") ?: "GBP") == "GBP") {
                rows.put(JSONObject().put("account", "Trading").put("date", "2026-11-02").put("description", "Train")
                    .put("id", entry).put("flow", "payments").put("currency", "GBP").put("amount", "-23.40")
                    .put("exclusion", if (missing) "missing_rate" else null))
            }
        }
        if (period.has("currency")) data.put("reporting", total(period.text("currency"), if (missing || !present) "0.00" else "23.40"))
        data.put("period", period).put("balances", JSONArray(accounts)).put("totals", totals).put("sources", rows)
            .put("excludedMissingRate", if (missing) 1 else 0).put("total", rows.length()).put("page", 1)
            .put("canExport", true).put("exports", JSONArray(listOfNotNull(frozen)))
    }

    fun detail(path: String, body: String?, data: JSONObject) {
        val amount = plans.lastEntry?.text("amount") ?: "-23.40"
        if (path.contains("/receipt-matches/")) {
            data.put("source", "entry").put("sourceId", entry).put("page", 1).put("hasNext", false)
                .put("candidates", JSONArray().put(JSONObject(receipts.first().toString()).put("receiptRevision", book.revision)))
            return
        }
        if (body != null) {
            val request = JSONObject(body)
            val command = request.obj("command")
            val result = if (path.endsWith("/labels")) saveLabel(command) else {
                check(command.getInt("expectedRevision") == revision)
                val parts = command.rows("splits")
                if (parts.isNotEmpty()) check(parts.sumOf { it.text("amount").toBigDecimal() }.compareTo(amount.toBigDecimal()) == 0)
                current?.let { history.add(0, it) }
                revision++
                val tags = command.getJSONArray("tagIds")
                current = JSONObject().put("revision", revision).put("actorName", "Bookkeeper")
                    .put("savedAt", wireTime(java.util.Date())).put("splits", JSONArray(parts.map { part ->
                        part.put("name", labels.single { it.id == part.text("categoryId") }.text("name"))
                    })).put("tags", JSONArray((0 until tags.length()).map { i -> labels.single { it.id == tags.getString(i) } }))
                entry
            }
            data.put("key", request.getString("key")).put("resultId", result)
            return
        }
        data.put("write", true).put("labels", JSONArray(labels)).put("transfer", false).put("entryId", entry)
            .put("history", JSONArray(history)).put("current", current ?: JSONObject.NULL)
            .put("money", JSONObject().put("currency", "GBP").put("amount", amount))
    }

    private fun saveLabel(command: JSONObject): String {
        if (command.text("action") == "create") {
            val id = UUID.randomUUID().toString()
            labels.add(JSONObject().put("id", id).put("name", command.text("name")).put("group", command.text("group"))
                .put("kind", command.opt("kind")).put("revision", 1).put("archived", false))
            return id
        }
        val row = labels.single { it.id == command.id }
        check(row.getInt("revision") == command.getInt("expectedRevision"))
        row.put("revision", row.getInt("revision") + 1)
        if (command.text("action") == "rename") row.put("name", command.text("name"))
        else row.put("archived", command.text("action") == "archive")
        return row.id
    }

    private fun save(command: JSONObject): String {
        if (command.text("action").startsWith("statement") || command.text("action") == "matchGroup") return bank.save(command)
        if (command.has("templateId") || command.has("scheduleId") ||
            command.text("action") in listOf("createTemplate", "schedule", "entry")) return plans.save(command)
        if (command.text("action") == "matchReceipt") {
            check(command.text("entryId") == entry && command.text("receiptId") == receipts.first().id)
            book.save(command)
            linked = receipts.first().id
            return entry
        }
        if (command.text("receiptId") == SAMPLE_RECEIPT || command.text("action") == "receipt") {
            val id = book.save(command)
            if (command.text("action") == "detachReceipt") linked = null
            return id
        }
        if (command.text("action") == "account") {
            val money = command.obj("opening")
            val id = UUID.randomUUID().toString()
            accounts.add(account(id, command.getString("name"), money.getString("currency"), money.getString("amount")))
            return id
        }
        val row = accounts.single { it.id == command.text("accountId") }
        when (command.getString("action")) {
            "renameAccount" -> {
                check(command.text("expectedName") == row.text("title"))
                row.put("title", command.getString("name"))
            }
            "archiveAccount" -> row.put("archived", true)
            "reactivateAccount" -> row.put("archived", false)
            else -> throw PageFailure("HTTP_400")
        }
        return row.id
    }
}
