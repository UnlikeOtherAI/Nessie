package works.nessie.chat

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

internal const val SAMPLE_FINANCE_TEAM = "6b82da65-60f8-4a40-b259-a62d6e295f7c"
internal const val SAMPLE_FINANCE_ORG = "8d81f4a5-b8f1-489f-9ed9-34ae255badef"
internal const val SAMPLE_BINDING = "55f3de5f-e659-4686-a2d7-fa8e772be18a"

internal fun exampleCustomers(path: String, data: JSONObject) {
    val uri = Uri.parse(path)
    val base = JSONObject(data.toString()).put("provider", "deepcrm").put("authorityBindingId", SAMPLE_BINDING)
    val binding = JSONObject(base.toString()).put("authorityId", "be77020c-3467-4308-9bbe-8848511b05d8")
        .put("namespaceId", "fbb27fce-3994-4356-ba7f-ddcee68c4818")
    data.put("binding", binding).put("provenance", JSONObject().put("source", "deepcrm")
        .put("visibility", "current_viewer").put("financialRecords", "unavailable")
        .put("authorityVersion", "4").put("catalogSchemaVersion", "1").put("observedAt", wireTime(java.util.Date())))
    fun role(kind: String, objectId: String) = JSONObject().put("role", kind).put("state", "ready")
        .put("nativeObjectId", objectId).put("objectType", kind).put("schemaVersion", "3").put("label", objectId)
    if (uri.lastPathSegment == "capabilities") {
        data.put("state", "ready").put("roles", JSONArray().put(role("business", "firms")).put(role("person", "people")))
        return
    }
    check(uri.getQueryParameter("authorityBindingId") == SAMPLE_BINDING)
    val person = uri.getQueryParameter("role") == "person" || uri.getQueryParameter("nativeObjectId") == "people"
    val name = if (person) "Jo Green" else "Cedar & Co"
    val reference = base.put("nativeObjectId", if (person) "people" else "firms")
        .put("nativeRecordId", if (person) "jo" else "cedar/uk+4")
    fun contact(key: String, value: String) = JSONObject().put("key", key).put("label", key).put("type", key).put("value", value)
    val client = JSONObject().put("reference", reference).put("role", if (person) "person" else "business")
        .put("displayName", name).put("redactedKeys", JSONArray().put("phone")).put("schemaVersion", "3")
        .put("recordVersion", "2").put("contactFields", JSONArray().put(contact("email", "orders@example.invalid"))
            .put(contact("phone", "HIDDEN_FIELD")))
    if (uri.lastPathSegment == "resolve") {
        check(reference.keys().asSequence().all { reference.getString(it) == uri.getQueryParameter(it) })
        data.put("client", client)
    } else {
        val records = JSONArray()
        if (name.contains(uri.getQueryParameter("query").orEmpty(), ignoreCase = true)) records.put(client)
        data.put("records", records).put("coverage", "exhausted").put("nextCursor", JSONObject.NULL)
    }
}
