package works.nessie.chat

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor

/** Asks an expression of a value. */
internal object AutoJMESRun {
    fun value(node: AutoJMESNode, data: AutoValue): AutoValue = when (node) {
        AutoJMESNode.Current -> data
        is AutoJMESNode.Literal -> node.value
        is AutoJMESNode.Field -> data[node.name]
        is AutoJMESNode.Index -> {
            val items = data.items
            items.getOrNull(if (node.at < 0) items.size + node.at else node.at) ?: AutoValue.NULL
        }
        is AutoJMESNode.Then -> value(node.right, value(node.left, data))
        is AutoJMESNode.Each -> each(value(node.left, data), node.spread, node.right)
        is AutoJMESNode.Items ->
            if (data.isNull) AutoValue.NULL else AutoValue.of(node.nodes.map { value(it, data) })
        is AutoJMESNode.Hash -> if (data.isNull) AutoValue.NULL else {
            AutoValue.of(node.pairs.associate { (name, inner) -> name to value(inner, data) })
        }
        is AutoJMESNode.Compare -> compare(node.sign, value(node.left, data), value(node.right, data))
        is AutoJMESNode.And -> value(node.left, data).let { if (truthy(it)) value(node.right, data) else it }
        is AutoJMESNode.Or -> value(node.left, data).let { if (truthy(it)) it else value(node.right, data) }
        is AutoJMESNode.Not -> AutoValue(!truthy(value(node.inner, data)))
        is AutoJMESNode.Call -> AutoJMESCall(node.arguments, data).answer(node.name)
        is AutoJMESNode.Reference -> throw AutoJMESRefusal()
    }

    private fun truthy(value: AutoValue): Boolean = when (val raw = value.raw) {
        is Boolean -> raw
        is String -> raw.isNotEmpty()
        else -> !value.isEmpty
    }

    private fun compare(sign: String, left: AutoValue, right: AutoValue): AutoValue {
        if (sign == "==") return AutoValue(left == right)
        if (sign == "!=") return AutoValue(left != right)
        val first = left.number ?: return AutoValue.NULL
        val second = right.number ?: return AutoValue.NULL
        return AutoValue(when (sign) {
            "<" -> first < second
            "<=" -> first <= second
            ">" -> first > second
            else -> first >= second
        })
    }

    private fun slice(items: List<AutoValue>, slice: AutoJMESSpread.Slice): List<AutoValue> {
        val count = items.size
        val step = slice.step
        fun bound(value: Int?, usual: Int): Int {
            if (value == null) return usual
            val moved = if (value < 0) value + count else value
            return if (step > 0) moved.coerceIn(0, count) else moved.coerceIn(-1, count - 1)
        }
        val first = bound(slice.start, if (step > 0) 0 else count - 1)
        val last = bound(slice.stop, if (step > 0) count else -1)
        return generateSequence(first) { it + step }.takeWhile { if (step > 0) it < last else it > last }
            .map { items[it] }.toList()
    }

    private fun each(base: AutoValue, spread: AutoJMESSpread, right: AutoJMESNode): AutoValue {
        val fits = if (spread == AutoJMESSpread.Values) base.isObject else base.raw is List<*>
        if (!fits) return AutoValue.NULL
        val items = when (spread) {
            AutoJMESSpread.Values -> base.fields.toSortedMap().values.toList()
            AutoJMESSpread.All -> base.items
            AutoJMESSpread.Flat -> base.items.flatMap { if (it.raw is List<*>) it.items else listOf(it) }
            is AutoJMESSpread.Slice -> slice(base.items, spread)
            is AutoJMESSpread.Filter -> base.items.filter { truthy(value(spread.condition, it)) }
        }
        return AutoValue.of(items.map { value(right, it) }.filter { !it.isNull })
    }
}

/** One function call: what it is given, and what it answers. */
private class AutoJMESCall(private val nodes: List<AutoJMESNode>, private val data: AutoValue) {
    private fun reference(index: Int): AutoJMESNode =
        (nodes[index] as? AutoJMESNode.Reference)?.inner ?: throw AutoJMESRefusal()

    private fun argument(index: Int): AutoValue = AutoJMESRun.value(nodes[index], data)

    private fun need(count: Int) {
        if (nodes.size != count) throw AutoJMESRefusal()
    }

    fun answer(name: String): AutoValue = when (name) {
        "map", "sort_by", "max_by", "min_by" -> {
            need(2)
            by(name)
        }
        "merge" -> AutoValue.of(nodes.indices.fold(emptyMap<String, AutoValue>()) { all, index ->
            all + fields(argument(index))
        })
        "not_null" -> {
            if (nodes.isEmpty()) throw AutoJMESRefusal()
            nodes.indices.asSequence().map { argument(it) }.firstOrNull { !it.isNull } ?: AutoValue.NULL
        }
        "contains", "starts_with", "ends_with", "join" -> {
            need(2)
            pair(name, argument(0), argument(1))
        }
        else -> {
            need(1)
            single(name, argument(0))
        }
    }

    private fun by(name: String): AutoValue {
        val mapped = name == "map"
        val list = items(argument(if (mapped) 1 else 0))
        val inner = reference(if (mapped) 0 else 1)
        val keys = list.map { AutoJMESRun.value(inner, it) }
        if (mapped) return AutoValue.of(keys)
        val order = sorted(keys)
        if (name == "sort_by") return AutoValue.of(order.map { list[it] })
        // The first of equals, whichever end is asked for.
        val best = (if (name == "max_by") order.lastOrNull() else order.firstOrNull()) ?: return AutoValue.NULL
        return list[keys.indexOf(keys[best])]
    }

    private fun pair(name: String, first: AutoValue, second: AutoValue): AutoValue = when (name) {
        "contains" -> AutoValue(if (first.raw is List<*>) second in first.items else {
            val part = second.raw as? String
            string(first).let { part != null && part in it }
        })
        "starts_with" -> AutoValue(string(first).startsWith(string(second)))
        "ends_with" -> AutoValue(string(first).endsWith(string(second)))
        else -> AutoValue(items(second).map { string(it) }.joinToString(string(first)))
    }

    private fun single(name: String, value: AutoValue): AutoValue = when (name) {
        "abs" -> AutoValue(abs(number(value)))
        "ceil" -> AutoValue(ceil(number(value)))
        "floor" -> AutoValue(floor(number(value)))
        "sum" -> AutoValue(items(value).sumOf { number(it) })
        "avg" -> items(value).map { number(it) }.let { AutoValue(if (it.isEmpty()) null else it.average()) }
        "length" -> AutoValue(when (val raw = value.raw) {
            is String -> raw.codePointCount(0, raw.length)
            is List<*> -> raw.size
            is Map<*, *> -> raw.size
            else -> throw AutoJMESRefusal()
        }.toDouble())
        "keys" -> AutoValue.of(fields(value).keys.sorted())
        "values" -> AutoValue.of(fields(value).toSortedMap().values)
        "max", "min", "sort" -> {
            val list = items(value)
            val order = sorted(list).map { list[it] }
            when (name) {
                "sort" -> AutoValue.of(order)
                "max" -> order.lastOrNull() ?: AutoValue.NULL
                else -> order.firstOrNull() ?: AutoValue.NULL
            }
        }
        "reverse" -> if (value.isText) AutoValue(value.text.reversed()) else AutoValue.of(items(value).reversed())
        "to_array" -> if (value.raw is List<*>) value else AutoValue.of(listOf(value))
        "to_string" -> if (value.isText) value else AutoValue(value.wire.toString().replace("\\/", "/"))
        "to_number" -> if (value.number != null) value else AutoValue(value.text.trim().toDoubleOrNull())
        "type" -> AutoValue(when (value.raw) {
            null -> "null"
            is Map<*, *> -> "object"
            is List<*> -> "array"
            is String -> "string"
            is Boolean -> "boolean"
            else -> "number"
        })
        else -> throw AutoJMESRefusal()
    }

    private fun items(value: AutoValue): List<AutoValue> =
        if (value.raw is List<*>) value.items else throw AutoJMESRefusal()

    private fun fields(value: AutoValue): Map<String, AutoValue> =
        if (value.isObject) value.fields else throw AutoJMESRefusal()

    private fun string(value: AutoValue): String = value.raw as? String ?: throw AutoJMESRefusal()
    private fun number(value: AutoValue): Double = value.number ?: throw AutoJMESRefusal()

    /** The places of the values in order: all numbers, or all texts. Equals keep the order they came in. */
    private fun sorted(values: List<AutoValue>): List<Int> {
        if (values.firstOrNull()?.number != null) {
            val numbers = values.map { number(it) }
            return values.indices.sortedBy { numbers[it] }
        }
        val texts = values.map { string(it) }
        return values.indices.sortedBy { texts[it] }
    }
}
