package works.nessie.chat

import org.json.JSONObject
import java.time.LocalDate
import java.time.ZoneId

internal data class CashCadence(
    val unit: String, val interval: String, val shortMonth: String, val zone: String,
    val end: String, val until: String, val count: String,
) {
    companion object {
        val units = listOf("day", "week", "month", "year")
        fun initial(row: JSONObject): CashCadence {
            val saved = row.obj("schedule")
            return CashCadence(row.text("unit").ifEmpty { "month" }, row.optInt("interval", 1).toString(),
                saved.text("shortMonth").ifEmpty { "lastDay" }, saved.text("timeZone").ifEmpty { "UTC" },
                if (!saved.isNull("endsOn")) "date" else if (!saved.isNull("remaining")) "count" else "never",
                saved.text("endsOn"), saved.opt("remaining")?.takeIf { it != JSONObject.NULL }?.toString().orEmpty())
        }
    }

    fun command(date: String): JSONObject? {
        val step = interval.toIntOrNull()?.takeIf { it in 1..365 } ?: return null
        if (unit !in units || runCatching { ZoneId.of(zone); LocalDate.parse(date) }.isFailure) return null
        val result = JSONObject().put("unit", unit).put("interval", step).put("shortMonth", shortMonth)
            .put("timeZone", zone).put("endsOn", JSONObject.NULL).put("count", JSONObject.NULL)
        when (end) {
            "date" -> {
                if (until < date || runCatching { LocalDate.parse(until) }.isFailure) return null
                result.put("endsOn", until)
            }
            "count" -> result.put("count", count.toIntOrNull()?.takeIf { it in 1..10000 } ?: return null)
        }
        return result
    }

    fun preview(date: String, row: JSONObject): List<String> {
        if (command(date) == null) return emptyList()
        val step = interval.toLong()
        val same = row.text("nextDate") == date && row.text("unit") == unit
        var next = LocalDate.parse(date)
        val anchor = if (same) row.obj("schedule").text("startsOn").takeLast(2).toIntOrNull() ?: next.dayOfMonth else next.dayOfMonth
        val limit = if (end == "count") minOf(count.toInt(), 3) else 3
        return buildList {
            while (size < limit && next.year <= 9999 && (end != "date" || next.toString() <= until)) {
                add(next.toString())
                next = when (unit) {
                    "day" -> next.plusDays(step)
                    "week" -> next.plusWeeks(step)
                    else -> {
                        var first = next.withDayOfMonth(1)
                        do {
                            first = first.plusMonths(if (unit == "year") step * 12 else step)
                        } while (first.year <= 9999 && anchor > first.lengthOfMonth() && shortMonth == "skip")
                        first.withDayOfMonth(minOf(first.lengthOfMonth(), anchor))
                    }
                }
            }
        }
    }
}

internal data class CashPlanDraft(
    val action: String, val row: JSONObject, val kind: String, val entry: CashEntry, val cadence: CashCadence,
    val missed: String = "review",
) {
    companion object {
        fun initial(action: String, row: JSONObject, account: JSONObject?): CashPlanDraft {
            val saved = row.obj("template")
            val kind = when {
                saved.has("kind") -> saved.text("kind")
                action == "createTemplate" -> "expense"
                row.has("destinationId") -> "transfer"
                else -> "entry"
            }
            val draft = CashEntry.initial(if (kind == "transfer") "transfer" else "entry", JSONObject())
            val picks = mutableMapOf<String, JSONObject>()
            val values = draft.values.toMutableMap()
            if (account != null) picks["account"] = account
            if (row.id.isNotEmpty()) {
                values["name"] = row.text("title")
                values["description"] = saved.text("description").ifEmpty { row.text("title") }
                values["category"] = saved.text("categoryId")
                for (key in listOf("amount", "receivedAmount", "feeAmount")) values[key] = row.text(key)
                if (!row.isNull("nextDate")) values["date"] = row.text("nextDate")
                picks["account"] = JSONObject().put("id", row.text("accountId")).put("title", row.text("account"))
                    .put("currency", row.text("currency"))
                if (!row.isNull("destinationId")) picks["destination"] = JSONObject().put("id", row.text("destinationId"))
                    .put("title", row.text("transferAccount")).put("currency", row.text("destinationCurrency"))
                if (!saved.isNull("supplierId")) picks["supplier"] = JSONObject().put("id", saved.text("supplierId"))
                    .put("title", saved.text("supplier"))
            }
            return CashPlanDraft(action, row, kind, draft.copy(values = values, picks = picks), CashCadence.initial(row))
        }
    }

    val template get() = action in listOf("createTemplate", "editTemplate", "archiveTemplate")
    val recurring get() = action in listOf("schedule", "editSchedule")
    val financial get() = recurring || action in listOf("createTemplate", "editTemplate", "use", "postScheduled")

    fun changeKind(value: String) = copy(kind = value, entry = entry.copy(
        action = if (value == "transfer") "transfer" else "entry",
        picks = entry.picks - listOf("destination", "supplier"),
        values = entry.values - listOf("category", "receivedAmount", "feeAmount"),
    ))

    fun fresh(now: JSONObject) = row.id == now.id && row.text("nextDate") == now.text("nextDate") &&
        listOf("template", "schedule").all { row.obj(it).optInt("revision") == now.obj(it).optInt("revision") }

    private fun templateCommand(): JSONObject? {
        val result = JSONObject().put("action", action)
        if (action != "createTemplate") {
            result.put("templateId", row.id).put("expectedRevision", row.obj("template").getInt("revision"))
        }
        if (action == "archiveTemplate") return result
        val name = entry["name"].trim()
        val description = entry["description"].trim()
        val account = entry.account ?: return null
        val scale = recordFinanceScales[entry.source] ?: return null
        if (name.length !in 1..240 || description.length !in 1..240 || !financeId(account.id)) return null
        result.put("name", name).put("kind", kind).put("description", description).put("accountId", account.id)
        if (entry["amount"].isNotEmpty()) {
            val value = financeDecimal(entry["amount"], scale, true) ?: return null
            if (value.startsWith("-") != (kind == "expense") || value.none { it in '1'..'9' }) return null
            result.put("amount", value)
        }
        if (kind == "transfer") {
            val destination = entry.picks["destination"] ?: return null
            if (account.id == destination.id) return null
            result.put("destinationId", destination.id)
        } else {
            entry.picks["supplier"]?.let { result.put("supplierId", it.id) }
            if (entry["category"].isNotEmpty()) result.put("categoryId", entry["category"])
        }
        return result
    }

    fun command(): JSONObject? {
        if (action == "use") return entry.command()
        if (template) return templateCommand()
        val result = JSONObject().put("action", action)
        if (action != "schedule") result.put("scheduleId", row.id).put("expectedDate", row.text("nextDate"))
            .put("expectedRevision", row.obj("schedule").getInt("revision"))
        if (action == "resumeSchedule") result.put("missed", missed)
        if (!financial) return result
        val fields = entry.command() ?: return null
        val correction = JSONObject()
        for (key in listOf("amount", "description", "receivedAmount", "feeAmount")) correction.put(key, fields.opt(key))
        if (action == "postScheduled") {
            if (kind == "transfer" && !correction.has("feeAmount")) correction.put("feeAmount", JSONObject.NULL)
            return result.put("correction", correction)
        }
        val rule = cadence.command(entry["date"]) ?: return null
        for (item in listOf(rule, correction)) for (key in item.keys()) result.put(key, item.get(key))
        result.put("date", entry["date"])
        if (action == "schedule") result.put("accountId", fields.getString("accountId")).put("destinationId", fields.opt("destinationId"))
        return result
    }
}
