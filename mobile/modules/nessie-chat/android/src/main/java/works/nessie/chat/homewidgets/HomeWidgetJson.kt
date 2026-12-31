package works.nessie.chat

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * A piece of a stored document. A design outlives the app that made it, so what this app does not know is left out
 * instead of refused.
 */
@JvmInline
internal value class HomeWidgetJson(private val raw: Any?) {
    operator fun get(key: String) = HomeWidgetJson((raw as? JSONObject)?.opt(key))

    val exists get() = raw != null && raw != JSONObject.NULL
    val text get() = raw as? String
    val flag get() = raw as? Boolean
    val number get() = (raw as? Number)?.toDouble()
    val length get() = number?.toFloat()
    val items: List<HomeWidgetJson>
        get() = (raw as? JSONArray)?.let { list -> List(list.length()) { HomeWidgetJson(list.opt(it)) } }.orEmpty()
    val fields: Map<String, HomeWidgetJson>
        get() = (raw as? JSONObject)?.let { whole ->
            whole.keys().asSequence().associateWith { HomeWidgetJson(whole.opt(it)) }
        }.orEmpty()
    val array get() = raw as? JSONArray

    /** The document again, for a file or the server. */
    val document get() = (raw as? JSONObject)?.toString()

    companion object {
        fun read(document: String): HomeWidgetJson? = try {
            HomeWidgetJson(JSONObject(document))
        } catch (_: JSONException) {
            null
        }
    }
}
