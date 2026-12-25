package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

/** One change not yet acknowledged: a top-level field of the patch. Equal only to itself. */
internal class AccountsWidgetChange(val field: String, val value: Any)

private val ACCOUNTS_WIDGET_SECTIONS = setOf("appearance", "intake", "limits")

/**
 * The record with every change still on its way laid over it. The page draws this and builds the next change
 * from it, so a second quick change never sends back the value the first one replaced (the web's draft).
 */
internal fun accountsWidgetDraft(record: JSONObject, pending: List<AccountsWidgetChange>): JSONObject {
    val draft = JSONObject(record.toString())
    for (change in pending) {
        val value = change.value
        if (change.field in ACCOUNTS_WIDGET_SECTIONS && value is JSONObject) {
            val section = draft.optJSONObject(change.field) ?: JSONObject().also { draft.put(change.field, it) }
            value.keys().forEach { section.put(it, value.get(it)) }
        } else draft.put(change.field, value)
    }
    return draft
}

/** The wire takes a chosen folder by its id alone; the draft holds the whole folder, so it can be named. */
internal fun accountsWidgetWire(change: AccountsWidgetChange): Any {
    val folders = change.value as? JSONArray
    if (change.field != "answerSources" || folders == null) return change.value
    return JSONArray((0 until folders.length()).map {
        JSONObject().put("spaceId", folders.getJSONObject(it).getString("spaceId"))
    })
}
