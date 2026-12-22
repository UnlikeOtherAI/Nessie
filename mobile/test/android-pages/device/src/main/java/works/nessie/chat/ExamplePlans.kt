package works.nessie.chat

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

internal const val SAMPLE_SCHEDULE = "3917d146-eda0-43bd-96f7-83f57ef98d94"
private const val TEMPLATE = "2917d146-eda0-43bd-96f7-83f57ef98d94"
private const val MOVEMENT = "4917d146-eda0-43bd-96f7-83f57ef98d94"

internal class ExamplePlans {
    var lastEntry: JSONObject? = null
        private set

    private fun row(id: String, title: String) = JSONObject().put("id", id).put("title", title)
        .put("account", "Trading").put("accountId", "fe4f0882-19c1-4738-b67b-85f41d8df721")
        .put("currency", "GBP").put("amount", "-23.40")

    private val details = JSONObject().put("state", "active").put("today", "2026-12-21").put("revision", 1)
        .put("timeZone", "Europe/London").put("shortMonth", "lastDay").put("startsOn", "2026-10-31")
        .put("nextDates", JSONArray(listOf("2026-11-30", "2026-12-31", "2027-01-31")))
    private val schedule = row(SAMPLE_SCHEDULE, "Travel pass").put("schedule", details)
        .put("unit", "month").put("interval", 1).put("nextDate", "2026-11-30")
    private val template = row(TEMPLATE, "Rail fare").put("template", JSONObject().put("kind", "expense")
        .put("description", "Train").put("revision", 1).put("unavailable", false))
    private val history = JSONArray().put(row(MOVEMENT, "Travel pass").put("date", "2026-10-31")
        .put("status", "posted").put("entryId", MOVEMENT))

    fun rows(area: String, uri: Uri, data: JSONObject): List<JSONObject> {
        if (area == "templates") {
            return if (template.optBoolean("archived") && uri.getQueryParameter("templateId") == null) emptyList()
                else listOf(template)
        }
        if (uri.getQueryParameter("scheduleId") != null) data.put("scheduleHistory",
            JSONObject().put("rows", history).put("total", history.length()))
        return listOf(schedule)
    }

    fun save(input: JSONObject): String {
        val action = input.getString("action")
        if (action == "entry") {
            val amount = input.getString("amount")
            check(input.getString("accountId") == template.getString("accountId"))
            check(financeDecimal(amount, 2, signed = true) != null)
            lastEntry = row(MOVEMENT, input.getString("description")).put("amount", amount)
                .put("date", input.getString("date")).put("matched", false).put("kind", "entry").put("canReverse", true)
            return MOVEMENT
        }
        if (input.has("templateId") || action == "createTemplate") {
            val saved = template.getJSONObject("template")
            if (input.has("templateId")) check(input.getInt("expectedRevision") == saved.getInt("revision"))
            if (action == "archiveTemplate") template.put("archived", true)
            else {
                template.put("title", input.getString("name")).put("amount", input.opt("amount"))
                saved.put("description", input.getString("description")).put("kind", input.getString("kind"))
            }
            saved.put("revision", saved.getInt("revision") + 1)
            return TEMPLATE
        }
        if (action != "schedule") {
            check(input.getString("expectedDate") == schedule.getString("nextDate"))
            check(input.getInt("expectedRevision") == details.getInt("revision"))
        }
        when (action) {
            "pauseSchedule" -> details.put("state", "paused")
            "resumeSchedule" -> details.put("state", "active")
            "stopSchedule" -> {
                details.put("state", "cancelled").put("nextDates", JSONArray())
                schedule.put("nextDate", JSONObject.NULL)
            }
            "skipSchedule", "postScheduled" -> {
                val item = row(MOVEMENT, schedule.getString("title")).put("date", schedule.getString("nextDate"))
                if (action == "postScheduled") item.put("entryId", MOVEMENT).put("status", "posted")
                else item.put("status", "skipped")
                history.put(item)
                val dates = details.getJSONArray("nextDates")
                dates.remove(0)
                schedule.put("nextDate", dates.opt(0) ?: JSONObject.NULL)
            }
            "schedule", "editSchedule" -> {
                schedule.put("title", input.getString("description")).put("nextDate", input.getString("date"))
                    .put("amount", input.getString("amount")).put("unit", input.getString("unit"))
                details.put("timeZone", input.getString("timeZone")).put("shortMonth", input.getString("shortMonth"))
            }
            else -> throw PageFailure("HTTP_400")
        }
        details.put("revision", details.getInt("revision") + 1)
        return SAMPLE_SCHEDULE
    }
}
