package works.nessie.chat

import org.json.JSONObject

private val curationTextKeys = listOf(
    "displayName", "shortDescription", "longDescription", "primaryCategory", "vendor", "websiteUrl",
    "documentationUrl", "repositoryUrl", "description",
)
private val curationListKeys = listOf("tags", "aliases")
private val curationRequired = listOf("displayName", "shortDescription", "description", "primaryCategory")

/** The editable copy of an app's catalogue entry. Live content stays as it is until changes are applied. */
internal data class AppCurationForm(
    val text: Map<String, String>,
    /** Comma-separated while it is typed, so a trailing comma survives. */
    val lists: Map<String, String>,
    val kept: String,
    val classification: String,
    val revision: Int,
) {
    /** The fields as the server takes them: what was not edited is sent back as it came. */
    fun fields(): JSONObject {
        val result = JSONObject(kept)
        curationTextKeys.forEach { name ->
            val value = text[name].orEmpty()
            if (value.isEmpty() && name !in curationRequired) result.put(name, JSONObject.NULL)
            else result.put(name, value)
        }
        curationListKeys.forEach { name -> result.put(name, appsArray(parts(lists[name].orEmpty()))) }
        return result
    }

    /** Whether only the classification differs from the record it was read from. */
    fun sameFields(record: JSONObject): Boolean {
        val stored = record.obj("fields")
        return curationTextKeys.all { text[it].orEmpty() == stored.text(it) } &&
            curationListKeys.all { parts(lists[it].orEmpty()) == stored.appsStrings(it) }
    }

    companion object {
        val categories = listOf(
            "communication", "development", "productivity", "crm_sales", "project_management", "customer_support",
            "data_databases", "analytics", "finance", "marketing", "files_documents", "ai_search", "infrastructure",
            "commerce", "other",
        )
        val classifications = listOf("nessie_made", "nessie_approved", "checked", "public_unverified")

        private fun parts(value: String): List<String> =
            value.split(",").map { it.trim() }.filter { it.isNotEmpty() }

        fun of(record: JSONObject): AppCurationForm {
            val source = if (record.isNull("candidate")) record else record.obj("candidate")
            val kept = source.obj("fields")
            return AppCurationForm(
                text = curationTextKeys.associateWith { kept.text(it) },
                lists = curationListKeys.associateWith { kept.appsStrings(it).joinToString(", ") },
                kept = kept.toString(),
                classification = source.text("classification"),
                revision = record.optInt("revision"),
            )
        }
    }
}
