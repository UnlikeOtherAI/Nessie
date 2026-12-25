package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal class ExampleBusinesses(first: String) {
    private var default = first
    private val rows = mutableListOf(
        entity(first, "Maple Studio", "maple"),
        entity("33aeee0b-08e2-4058-b2e4-80f402f5ab7d", "Cedar Studio", "cedar"),
    )

    private fun entity(id: String, name: String, slug: String) = JSONObject()
        .put("teamId", SAMPLE_FINANCE_TEAM).put("organizationId", SAMPLE_FINANCE_ORG)
        .put("id", id).put("name", name).put("slug", slug).put("countryCode", "GB").put("entityKind", "company")
        .put("currency", "GBP").put("archivedAt", JSONObject.NULL)

    @Synchronized
    fun answer(path: String, body: String?, data: JSONObject): String {
        val value = when {
            body == null -> {
                rows.forEach { it.put("isDefault", it.id == default) }
                data.put("entities", JSONArray(rows)).put("defaultEntityId", default)
            }
            path == "$FINANCE_API/entities" -> {
                val input = JSONObject(body)
                check(input.text("currency").matches(Regex("[A-Z]{3}")) && input.text("reportingTimezone") == "UTC")
                check(input.getInt("fiscalYearStartMonth") == 1 && input.getInt("fiscalYearStartDay") == 1)
                if (rows.any { it.text("name") == input.text("name") }) throw PageFailure("HTTP_409")
                val id = UUID.randomUUID().toString()
                val row = entity(id, input.getString("name"), "example-$id")
                for (key in input.keys()) row.put(key, input.get(key))
                rows.add(row)
                if (input.getBoolean("isDefault")) default = id
                row
            }
            else -> {
                val input = JSONObject(body)
                val row = rows.single { it.id == path.substringAfterLast('/') }
                if (input.optBoolean("isDefault")) default = row.id else {
                    check(input.getBoolean("archived"))
                    row.put("archivedAt", "2026-12-21T18:00:00.000Z")
                    if (row.id == default) default = rows.firstOrNull { it.isNull("archivedAt") }?.id.orEmpty()
                }
                row
            }
        }
        return JSONObject().put("data", value).toString()
    }
}
