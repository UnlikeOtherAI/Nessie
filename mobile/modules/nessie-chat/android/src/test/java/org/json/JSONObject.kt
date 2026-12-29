package org.json

open class JSONException(message: String) : Exception(message)

class JSONObject() {
    private val map = LinkedHashMap<String, Any?>()

    constructor(raw: String) : this() {
        val parsed = JSONTokener(raw).nextValue()
        if (parsed !is JSONObject) throw JSONException("Value is not a JSONObject")
        map.putAll(parsed.map)
    }

    constructor(copyFrom: Map<*, *>) : this() {
        for ((name, value) in copyFrom) map[name as String] = wrapped(value)
    }

    fun has(name: String): Boolean = map.containsKey(name)
    fun isNull(name: String): Boolean = !map.containsKey(name) || map[name] === NULL || map[name] == null
    fun length(): Int = map.size
    fun keys(): MutableIterator<String> = map.keys.iterator()

    fun get(name: String): Any {
        if (!map.containsKey(name)) throw JSONException("No value for $name")
        return map[name] ?: NULL
    }

    fun opt(name: String): Any? = map[name]

    fun getString(name: String): String = when (val v = get(name)) {
        is String -> v
        NULL -> throw JSONException("Value at $name is null")
        else -> v.toString()
    }

    fun optString(name: String): String = optString(name, "")
    fun optString(name: String, fallback: String): String {
        val v = map[name]
        return when {
            v == null || v === NULL -> fallback
            v is String -> v
            else -> v.toString()
        }
    }

    @JvmOverloads fun optLong(name: String, fallback: Long = 0L): Long = when (val v = map[name]) {
        is Number -> v.toLong()
        is String -> v.toLongOrNull() ?: fallback
        else -> fallback
    }

    private fun intValue(name: String): Int? = when (val v = map[name]) {
        is Number -> v.toInt()
        is String -> v.toIntOrNull()
        else -> null
    }

    fun getInt(name: String): Int = intValue(name) ?: throw JSONException("Value at $name is not an integer")

    @JvmOverloads fun optInt(name: String, fallback: Int = 0): Int = intValue(name) ?: fallback

    @JvmOverloads fun optBoolean(name: String, fallback: Boolean = false): Boolean = when (val v = map[name]) {
        is Boolean -> v
        is String -> if (v.equals("true", true)) true else if (v.equals("false", true)) false else fallback
        else -> fallback
    }

    fun getJSONObject(name: String): JSONObject =
        get(name) as? JSONObject ?: throw JSONException("Value at $name is not a JSONObject")

    fun optJSONObject(name: String): JSONObject? = map[name] as? JSONObject

    fun getJSONArray(name: String): JSONArray =
        get(name) as? JSONArray ?: throw JSONException("Value at $name is not a JSONArray")

    fun optJSONArray(name: String): JSONArray? = map[name] as? JSONArray

    fun put(name: String, value: Any?): JSONObject {
        if (value == null) map.remove(name) else map[name] = value
        return this
    }

    fun put(name: String, value: Int): JSONObject = put(name, value as Any)
    fun put(name: String, value: Long): JSONObject = put(name, value as Any)
    fun put(name: String, value: Double): JSONObject = put(name, value as Any)
    fun put(name: String, value: Boolean): JSONObject = put(name, value as Any)

    fun remove(name: String): Any? = map.remove(name)

    override fun toString(): String {
        val sb = StringBuilder().append('{')
        var first = true
        for ((k, v) in map) {
            if (!first) sb.append(',')
            first = false
            appendJsonString(k, sb)
            sb.append(':')
            appendJsonValue(v, sb)
        }
        return sb.append('}').toString()
    }

    companion object {
        @JvmField
        val NULL: Any = object {
            override fun equals(other: Any?): Boolean = other === this || other == null
            override fun hashCode(): Int = 0
            override fun toString(): String = "null"
        }
    }
}

/** A plain value as Android stores it: no value is NULL, and a map or a list is an object or an array. */
internal fun wrapped(value: Any?): Any = when (value) {
    null -> JSONObject.NULL
    is Map<*, *> -> JSONObject(value)
    is Collection<*> -> JSONArray(value)
    else -> value
}

internal fun appendJsonString(s: String, sb: StringBuilder) {
    sb.append('"')
    for (ch in s) {
        when (ch) {
            '"' -> sb.append("\\\"")
            '\\' -> sb.append("\\\\")
            '\b' -> sb.append("\\b")
            '\u000C' -> sb.append("\\f")
            '\n' -> sb.append("\\n")
            '\r' -> sb.append("\\r")
            '\t' -> sb.append("\\t")
            else -> if (ch.code < 0x20) sb.append(String.format("\\u%04x", ch.code)) else sb.append(ch)
        }
    }
    sb.append('"')
}

internal fun appendJsonValue(v: Any?, sb: StringBuilder) {
    when (v) {
        null, JSONObject.NULL -> sb.append("null")
        is Boolean -> sb.append(v.toString())
        is Number -> sb.append(v.toString())
        is String -> appendJsonString(v, sb)
        is JSONObject -> sb.append(v.toString())
        is JSONArray -> sb.append(v.toString())
        else -> appendJsonString(v.toString(), sb)
    }
}
