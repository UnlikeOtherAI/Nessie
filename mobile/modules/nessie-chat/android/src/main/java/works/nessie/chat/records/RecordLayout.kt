package works.nessie.chat

import org.json.JSONObject

// The web's record form layout (record-form-layout.ts): what a person fills in first, the rest behind "More fields".
internal data class RecordGroup(val id: String, val label: String, val fields: List<JSONObject>)
internal data class RecordLayout(val primary: List<JSONObject>, val more: List<RecordGroup>)

private val systemKeys = setOf("last_activity_at", "created_at", "updated_at", "createdate", "lastmodifieddate",
    "hs_object_id")
private val orders = mapOf(
    "person" to listOf("name", "firstname", "lastname", "emails", "email", "phones", "phone", "mobilephone",
        "company", "title", "jobtitle", "job_title", "lifecycle_stage", "lifecyclestage"),
    "business" to listOf("name", "website", "domains", "domain", "industry", "size", "location", "lifecycle_stage",
        "lifecyclestage", "description"),
    "location" to listOf("name", "kind", "address", "phones", "emails", "website", "nessie_owned_by", "description"),
    "affiliation" to listOf("name", "person", "business", "location", "role", "title", "start_date", "end_date"),
)

private fun shape(schema: JSONObject): String {
    val kind = schema.text("kind")
    val type = schema.text("objectType")
    return when {
        kind == "contacts" || type in listOf("person", "people", "contact", "contacts") -> "person"
        kind == "businesses" || type in listOf("company", "companies", "business", "businesses") -> "business"
        type in listOf("nessie_location", "location") -> "location"
        type in listOf("nessie_affiliation", "affiliation") -> "affiliation"
        else -> "other"
    }
}

internal fun recordRequired(field: JSONObject) =
    (field.optBoolean("required") || field.optBoolean("profileRequired")) && !field.optBoolean("hasDefault")

/** A field the CRM owns is read, never asked for: it is shown only where there is something to read. */
internal fun recordShownFields(schema: JSONObject, valued: (JSONObject) -> Boolean, editing: Boolean) =
    schema.rows("fields").filter {
        it.text("key") !in systemKeys && it.text("type") != "unsupported" &&
            (!it.optBoolean("readOnly") || (editing && valued(it)))
    }

internal fun recordLayout(schema: JSONObject, shown: List<JSONObject>, valued: (JSONObject) -> Boolean): RecordLayout {
    val order = orders[shape(schema)].orEmpty()
    val name = schema.text("nameField")
    val ranked = shown.withIndex().sortedBy { (index, field) ->
        val key = field.text("key")
        when {
            key == name -> 0
            key in order -> order.indexOf(key) + 1
            else -> 1000 + index
        }
    }.map { it.value }
    val first = ranked.filter {
        it.text("key") == name || it.text("key") in order || recordRequired(it) || valued(it)
    }.toMutableList()
    if (order.isEmpty()) for (field in shown) if (first.size < 6 && field !in first) first += field
    val more = shown.filter { it !in first }.groupBy { it.text("group") }
        .map { (id, fields) -> RecordGroup(id, fields.first().text("groupLabel"), fields) }
    return RecordLayout(first, more)
}

private val templateLabels = mapOf("domains" to "domains", "emails" to "emails", "kind" to "kind",
    "phones" to "phones", "registry_id" to "registry identifier", "size" to "size", "tax_id" to "tax identifier",
    "websites" to "websites")

/** The CRM's own label, unless it still carries the standard template's vaguer one. */
internal fun PageSession.fieldLabel(field: JSONObject): String {
    val key = field.text("key")
    if (key == "lifecycle_stage" || key == "lifecyclestage") return records("lifecycle.label")
    if (templateLabels[key] == field.clientsLabel().trim().lowercase()) return records("fieldNames.$key")
    return field.clientsLabel()
}

private val helpKeys = setOf("domains", "lifecycle_stage", "nessie_owned_by", "nessie_operated_by",
    "nessie_physical_parent", "source")

internal fun PageSession.fieldHelp(field: JSONObject, locked: Boolean): String? = when {
    locked -> records("fields.readOnly")
    field.text("description").isNotEmpty() -> field.text("description")
    field.text("key") in helpKeys -> records("fieldHelp." + field.text("key"))
    else -> null
}

internal fun recordPlaceholder(key: String) = mapOf("domains" to "example.com", "email" to "name@example.com",
    "emails" to "name@example.com", "linkedin" to "https://www.linkedin.com/in/…", "website" to "https://",
    "websites" to "https://")[key]

private val decimalPattern = Regex("-?(0|[1-9][0-9]*)(\\.[0-9]{1,4})?")
private val emailPattern = Regex("[^@\\s]+@[^@\\s]+\\.[^@\\s]+")

internal fun recordValid(field: JSONObject, value: Any?): Boolean {
    val required = recordRequired(field)
    if (value == null || value == JSONObject.NULL) return !required
    val items = if (field.optBoolean("multiple")) {
        val array = value as? org.json.JSONArray ?: return false
        (0 until array.length()).map { array.get(it) }
    } else listOf(value)
    if (items.size > 200 || (items.isEmpty() && required)) return false
    return items.all { item ->
        val text = item as? String
        when (field.text("type")) {
            "number" -> item is Number && item.toDouble().isFinite()
            "boolean" -> item is Boolean
            "decimal" -> text != null && decimalPattern.matches(text)
            "select" -> field.rows("options").any { it.opt("value") == item }
            "reference" -> item is JSONObject && item.text("recordId").isNotEmpty()
            "url" -> text != null && android.net.Uri.parse(text).scheme != null
            "email" -> text != null && emailPattern.matches(text)
            "personal_name", "location", "currency", "hours" -> item is JSONObject && item.length() > 0
            "json" -> supportedRecordNode(field.obj("config").obj("schema"))
            else -> text != null && text.length <= 4000 && (!required || text.isNotBlank())
        }
    }
}
