package works.nessie.chat

import android.util.JsonReader
import android.util.JsonToken
import org.json.JSONArray
import org.json.JSONObject
import java.io.StringReader

/**
 * JSON that never changes and compares by what it holds, which `JSONObject` does not: an editor asks all the time
 * whether something changed. Inside are maps, lists, text, Double, Boolean and null.
 */
internal data class AutoValue(val raw: Any?) {
    operator fun get(name: String): AutoValue = AutoValue((raw as? Map<*, *>)?.get(name))

    val isNull: Boolean get() = raw == null
    val isObject: Boolean get() = raw is Map<*, *>
    val isText: Boolean get() = raw is String
    val isEmpty: Boolean get() = when (raw) {
        null -> true
        is Map<*, *> -> raw.isEmpty()
        is List<*> -> raw.isEmpty()
        else -> false
    }

    val text: String get() = raw as? String ?: ""
    val number: Double? get() = raw as? Double
    val count: Int get() = number?.toInt() ?: 0
    val yes: Boolean get() = raw == true
    val id: String get() = this["id"].text
    val items: List<AutoValue> get() = (raw as? List<*>)?.map { AutoValue(it) }.orEmpty()
    val strings: List<String> get() =
        (raw as? List<*>)?.filterIsInstance<String>()?.filter { it.isNotEmpty() }.orEmpty()
    val fields: Map<String, AutoValue> get() =
        (raw as? Map<*, *>)?.entries?.associate { (name, value) -> name.toString() to AutoValue(value) }.orEmpty()

    /** The object with one field set, or taken out with null. `NULL` writes a JSON null. */
    fun setting(name: String, next: Any?): AutoValue {
        val fields = LinkedHashMap<String, Any?>()
        (raw as? Map<*, *>)?.forEach { (key, value) -> fields[key.toString()] = value }
        if (next == null) fields.remove(name) else fields[name] = plain(next)
        return AutoValue(fields)
    }

    /** The value as `org.json` takes it. Whole numbers stay whole. */
    val wire: Any get() = encode(raw)
    val json: JSONObject get() = wire as? JSONObject ?: JSONObject()

    /** JSON as a person reads and edits it; a text is itself. */
    fun pretty(): String = raw as? String ?: StringBuilder().also { write(raw, "", it) }.toString()

    companion object {
        val NULL = AutoValue(null)

        fun of(value: Any?): AutoValue = AutoValue(plain(value))

        /** Null for text that is not one JSON value. The reader is strict: `org.json` would take a bare word. */
        fun parse(text: String): AutoValue? = runCatching {
            JsonReader(StringReader("[$text\n]")).use { reader ->
                reader.beginArray()
                val value = read(reader)
                reader.endArray()
                check(reader.peek() == JsonToken.END_DOCUMENT)
                AutoValue(value)
            }
        }.getOrNull()

        private fun plain(value: Any?): Any? = when (value) {
            null, JSONObject.NULL -> null
            is AutoValue -> value.raw
            is JSONObject -> LinkedHashMap<String, Any?>().apply {
                value.keys().forEach { put(it, plain(value.opt(it))) }
            }
            is JSONArray -> List(value.length()) { plain(value.opt(it)) }
            is Map<*, *> -> LinkedHashMap<String, Any?>().apply {
                value.forEach { (name, held) -> put(name.toString(), plain(held)) }
            }
            is Iterable<*> -> value.map { plain(it) }
            is Number -> value.toDouble()
            is Boolean -> value
            else -> value.toString()
        }

        private fun encode(raw: Any?): Any = when (raw) {
            null -> JSONObject.NULL
            is Map<*, *> -> JSONObject().apply { raw.forEach { (name, held) -> put(name.toString(), encode(held)) } }
            is List<*> -> JSONArray().apply { raw.forEach { put(encode(it)) } }
            is Double -> if (raw % 1.0 == 0.0 && raw in -1e15..1e15) raw.toLong() else raw
            else -> raw
        }

        private fun read(reader: JsonReader): Any? = when (reader.peek()) {
            JsonToken.BEGIN_OBJECT -> LinkedHashMap<String, Any?>().apply {
                reader.beginObject()
                while (reader.hasNext()) put(reader.nextName(), read(reader))
                reader.endObject()
            }
            JsonToken.BEGIN_ARRAY -> mutableListOf<Any?>().apply {
                reader.beginArray()
                while (reader.hasNext()) add(read(reader))
                reader.endArray()
            }
            JsonToken.STRING -> reader.nextString()
            JsonToken.NUMBER -> reader.nextDouble()
            JsonToken.BOOLEAN -> reader.nextBoolean()
            JsonToken.NULL -> {
                reader.nextNull()
                null
            }
            else -> error("Not a JSON value")
        }

        private fun write(raw: Any?, indent: String, out: StringBuilder) {
            val inner = "$indent  "
            when (raw) {
                is Map<*, *> -> if (raw.isEmpty()) out.append("{}") else {
                    raw.entries.forEachIndexed { index, (name, held) ->
                        out.append(if (index == 0) "{\n" else ",\n").append(inner)
                        out.append(quote(name.toString())).append(": ")
                        write(held, inner, out)
                    }
                    out.append('\n').append(indent).append('}')
                }
                is List<*> -> if (raw.isEmpty()) out.append("[]") else {
                    raw.forEachIndexed { index, held ->
                        out.append(if (index == 0) "[\n" else ",\n").append(inner)
                        write(held, inner, out)
                    }
                    out.append('\n').append(indent).append(']')
                }
                is String -> out.append(quote(raw))
                else -> out.append(encode(raw).toString())
            }
        }

        /** `org.json` writes a slash as `\/`, which nobody wants to read in an address. */
        private fun quote(text: String) = JSONObject.quote(text).replace("\\/", "/")
    }
}

/** An object written in code. A null is a JSON null; leave a field out by not naming it. */
internal fun autoObject(vararg fields: Pair<String, Any?>): AutoValue = AutoValue.of(mapOf(*fields))
