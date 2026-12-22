package works.nessie.chat

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Keep all reminders, register observations and acknowledgements inside the device probe. */
internal class ExampleCompliance(private val entity: String) {
    private val stamp = "2026-12-21T12:00:00.000Z"
    private val today = "2026-12-21"
    private val country = JSONObject().put("countryCode", "GB").put("countryName", "United Kingdom")
        .put("currency", "GBP").put("taxAuthority", "Sample authority")
    private val registry = JSONObject().put("countryCode", "GB").put("registerName", "Company register")
        .put("portalUrlTemplate", "https://example.invalid/companies/{id}").put("lookupHelp", "Example only")
        .put("apiKind", "public_open_api").put("publishedSignals", JSONArray(listOf("legal_name", "status")))
        .put("supportsAutoApi", true)
    private val filing = JSONObject().put("title", "Annual report").put("authority", "Sample authority")
        .put("category", "annual_accounts").put("cadence", "annual").put("dueRuleSummary", "Test calendar")
        .put("exportFormat", "xml").put("exportDialect", "Test format")
    private fun row(entityId: String) = JSONObject().put("teamId", SAMPLE_FINANCE_TEAM).put("organizationId", SAMPLE_FINANCE_ORG)
        .put("entityId", entityId).put("entityName", if (entityId == entity) "Maple Studio" else "Cedar Goods")
        .put("id", UUID.randomUUID().toString()).put("updatedAt", stamp)

    private fun monitor(entityId: String) = row(entityId).put("registerName", registry.text("registerName"))
        .put("externalCompanyId", "XYZ123").put("monitorMode", "auto_api").put("lastStatus", "pending")
        .put("portalUrl", "https://example.invalid/companies/XYZ123")
    private val monitors = mutableListOf(monitor(entity))
    private val events = mutableListOf<JSONObject>()
    private val items = mutableListOf<JSONObject>()

    init {
        check(complianceDays("0, 30, 7, 30, 365") == listOf(365, 30, 7, 0))
        check(complianceDays("") == emptyList<Int>() && complianceDays("-1") == null && complianceDays("366") == null)
        check(complianceDays("1.5") == null && complianceDays("0,1,2,3,4,5,6,7,8,9,10,11,12") == null)
        country.put("exports", JSONArray().put(filing)).put("registers", JSONArray().put(registry))
    }

    private fun dashboard(filter: String?, data: JSONObject): JSONObject {
        fun included(row: JSONObject) = filter == null || row.text("entityId") == filter
        val pending = items.filter { included(it) && it.text("status") != "submitted" }
        val summary = JSONObject().put("overdueCount", pending.count { it.text("dueDate") < today })
            .put("dueWithin30DaysCount", pending.count { it.text("dueDate") >= today && it.text("dueDate") < "2027-01-21" })
            .put("activeMonitorsCount", monitors.count(::included))
            .put("unacknowledgedChangesCount", events.count { included(it) && it.isNull("acknowledgedAt") })
        return data.put("asOfDate", today).put("summary", summary).put("obligations", JSONArray(items.filter(::included)))
            .put("monitors", JSONArray(monitors.filter(::included))).put("recentChanges", JSONArray(events.filter(::included)))
    }

    private fun apply(item: JSONObject, input: JSONObject): JSONObject {
        for (key in input.keys()) item.put(key, input.get(key))
        if (item.has("dueDate")) {
            val delta = java.time.LocalDate.parse(item.text("dueDate")).toEpochDay() - java.time.LocalDate.parse(today).toEpochDay()
            item.put("daysRemaining", delta)
        }
        return item
    }

    private fun observe(item: JSONObject, input: JSONObject): JSONObject {
        check(input.getBoolean("applyChanges"))
        val original = item.obj("lastSnapshot")
        val next = input.optJSONObject("manualSnapshot") ?: JSONObject().put("legalName", "Maple Studio")
        val changes = JSONArray()
        for (key in next.keys()) if (next.text(key) != original.text(key)) {
            changes.put(JSONObject().put("field", key).put("before", original.text(key)).put("after", next.text(key)))
        }
        item.put("lastSnapshot", next).put("lastCheckedAt", stamp).put("lastStatus", if (changes.length() == 0) "ok" else "changed")
        val result = JSONObject().put("monitor", item).put("updatedObligations", JSONArray()).put("changeEvent", JSONObject.NULL)
        if (changes.length() > 0) {
            val event = row(item.text("entityId")).put("summary", "Company record updated").put("detectedAt", stamp)
                .put("monitorId", item.id).put("diffs", changes).put("acknowledgedAt", JSONObject.NULL)
            events.add(0, event)
            result.put("changeEvent", event)
        }
        return result
    }

    @Synchronized
    fun answer(path: String, body: String?, data: JSONObject): String {
        val uri = Uri.parse(path)
        val route = requireNotNull(uri.path).removePrefix("$FINANCE_API/")
        val input = body?.let { JSONObject(it) } ?: JSONObject()
        val value = when {
            route == "compliance/dashboard" -> dashboard(uri.getQueryParameter("entityId"), data)
            route == "compliance/catalogue" -> JSONObject().put("countries", JSONArray().put(country))
            route.endsWith("/obligations/seed") -> {
                val selected = route.split('/')[1]
                val year = input.getInt("taxYear")
                check(year in 2025..2027)
                val day = "$year-12-31"
                val item = items.firstOrNull { it.text("entityId") == selected && it.text("statutoryDueDate") == day }
                    ?: apply(row(selected), filing.draftSet("dueDate", day)).put("statutoryDueDate", day)
                        .put("reminderDaysBefore", JSONArray(listOf(14, 7, 1))).also { items += it }
                val watcher = monitors.firstOrNull { it.text("entityId") == selected } ?: monitor(selected).also { monitors += it }
                data.put("entityId", selected).put("taxYear", year).put("monitor", watcher).put("obligations", JSONArray().put(item))
            }
            route == "compliance/obligations" -> apply(row(input.text("entityId")), input)
                .put("statutoryDueDate", input.text("dueDate")).also { items += it }
            route.startsWith("compliance/obligations/") -> apply(items.single { it.id == uri.lastPathSegment }, input)
            route == "registers/monitors" -> {
                check(input.getInt("pollIntervalHours") == 6 && input.getBoolean("enabled"))
                apply(monitor(input.text("entityId")), input).also { monitors += it }
            }
            route.endsWith("/check") -> observe(monitors.single { it.id == route.split('/')[2] }, input)
            route.endsWith("/acknowledge") -> events.single { it.id == route.split('/')[2] }.put("acknowledgedAt", stamp)
            else -> throw PageFailure("HTTP_404")
        }
        return JSONObject().put("data", value).toString()
    }
}
