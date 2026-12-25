package org.json

class JSONArray() {
    private val list = ArrayList<Any?>()

    constructor(raw: String) : this() {
        val parsed = JSONTokener(raw).nextValue()
        if (parsed !is JSONArray) throw JSONException("Value is not a JSONArray")
        list.addAll(parsed.list)
    }

    constructor(collection: Collection<*>) : this() {
        for (item in collection) list.add(wrapped(item))
    }

    fun length(): Int = list.size
    fun isNull(index: Int): Boolean = index !in list.indices || list[index] == null || list[index] === JSONObject.NULL

    fun get(index: Int): Any {
        if (index !in list.indices) throw JSONException("Index $index out of range")
        return list[index] ?: JSONObject.NULL
    }

    fun opt(index: Int): Any? = if (index in list.indices) list[index] else null
    fun getJSONObject(index: Int): JSONObject = get(index) as? JSONObject ?: throw JSONException("Not JSONObject at $index")
    fun optJSONObject(index: Int): JSONObject? = opt(index) as? JSONObject
    fun getJSONArray(index: Int): JSONArray = get(index) as? JSONArray ?: throw JSONException("Not JSONArray at $index")
    fun optJSONArray(index: Int): JSONArray? = opt(index) as? JSONArray
    fun getString(index: Int): String = get(index).toString()
    @JvmOverloads fun optString(index: Int, fallback: String = ""): String {
        val v = opt(index)
        return if (v == null || v === JSONObject.NULL) fallback else v.toString()
    }

    fun put(value: Any?): JSONArray {
        list.add(value ?: JSONObject.NULL)
        return this
    }

    fun put(value: Int): JSONArray = put(value as Any)
    fun put(value: Long): JSONArray = put(value as Any)
    fun put(value: Double): JSONArray = put(value as Any)
    fun put(value: Boolean): JSONArray = put(value as Any)

    override fun toString(): String {
        val sb = StringBuilder().append('[')
        for (i in list.indices) {
            if (i > 0) sb.append(',')
            appendJsonValue(list[i], sb)
        }
        return sb.append(']').toString()
    }
}
