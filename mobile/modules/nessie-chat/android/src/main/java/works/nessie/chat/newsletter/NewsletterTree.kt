package works.nessie.chat

import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/** Where a block goes in an email: the place it is held in and how many blocks of it stay before. */
internal data class NewsletterPlace(val slot: String, val index: Int) {
    companion object {
        const val ROOT = "root"
    }
}

/** A place in the block before or after another. `column` counts from one; null where there is only one place. */
internal data class NewsletterInside(
    val holder: String, val type: String, val isBelow: Boolean, val column: Int?, val place: NewsletterPlace,
)

/** The places a block holds other blocks in, in reading order. */
internal fun newsletterChildren(type: String, props: JSONObject): List<String> = when (type) {
    "Section", "Card" -> listOf("blocks")
    "Columns" -> when (props.text("layout")) {
        "quarters" -> listOf("left", "middle", "middleRight", "right")
        "thirds" -> listOf("left", "middle", "right")
        else -> listOf("left", "right")
    }
    else -> emptyList()
}

/** This object with one value changed; the rest is shared, and nothing given out before changes. */
internal fun JSONObject.changing(name: String, value: Any): JSONObject {
    val next = JSONObject()
    for (key in keys()) next.put(key, opt(key))
    return next.put(name, value)
}

/**
 * The edits made to an email's blocks, by the rules of `packages/schemas/src/newsletter-email-edit.ts`. Each answers
 * null when the change cannot be made: a block nobody has, or a kind that may not go where it was put.
 *
 * A place is named as the canvas names it: "root", or the block that holds it and which of its lists, "a1:blocks".
 */
internal object NewsletterTree {
    fun id(block: JSONObject): String = block.obj("props").text("id")

    private fun slot(block: JSONObject, list: String) = id(block) + ":" + list

    private fun shown(block: JSONObject) = newsletterChildren(block.text("type"), block.obj("props"))

    /** Every list a block has, a column its layout leaves out included. */
    private fun held(block: JSONObject) =
        if (block.text("type") == "Columns") listOf("left", "middle", "middleRight", "right") else shown(block)

    /** A Section goes only in the email itself, a column holds single blocks and Cards, a Card single blocks. */
    private fun holds(container: String?, type: String): Boolean = when {
        container == null -> true
        type == "Section" -> false
        container == "Section" -> true
        type == "Columns" -> false
        else -> container == "Columns" || type != "Card"
    }

    private fun list(slot: String, content: List<JSONObject>): List<JSONObject>? {
        if (slot == NewsletterPlace.ROOT) return content
        val holder = holder(slot, content) ?: return null
        return held(holder).firstOrNull { slot(holder, it) == slot }?.let { holder.obj("props").rows(it) }
    }

    /** The block a place belongs to; null for the email itself. */
    fun holder(slot: String, content: List<JSONObject>): JSONObject? {
        for (block in content) {
            for (name in held(block)) {
                if (slot(block, name) == slot) return block
                holder(slot, block.obj("props").rows(name))?.let { return it }
            }
        }
        return null
    }

    fun locate(id: String, content: List<JSONObject>, slot: String = NewsletterPlace.ROOT): NewsletterPlace? {
        val index = content.indexOfFirst { id(it) == id }
        if (index >= 0) return NewsletterPlace(slot, index)
        for (block in content) {
            for (name in held(block)) {
                locate(id, block.obj("props").rows(name), slot(block, name))?.let { return it }
            }
        }
        return null
    }

    fun find(id: String, content: List<JSONObject>): JSONObject? =
        locate(id, content)?.let { list(it.slot, content)?.getOrNull(it.index) }

    /** The kinds a place takes, of those there are. */
    fun kinds(types: List<String>, slot: String, content: List<JSONObject>): List<String> {
        val container = holder(slot, content)?.text("type")
        return types.filter { holds(container, it) }
    }

    fun insert(block: JSONObject, place: NewsletterPlace, content: List<JSONObject>): List<JSONObject>? {
        val list = list(place.slot, content) ?: return null
        if (!holds(holder(place.slot, content)?.text("type"), block.text("type"))) return null
        val index = place.index.coerceIn(0, list.size)
        return replacing(place.slot, list.take(index) + block + list.drop(index), content)
    }

    fun remove(id: String, content: List<JSONObject>): List<JSONObject>? {
        val place = locate(id, content) ?: return null
        val list = list(place.slot, content) ?: return null
        return replacing(place.slot, list.filterIndexed { index, _ -> index != place.index }, content)
    }

    /** The place is counted in the email as it is now, the moved block still in it. */
    fun move(id: String, place: NewsletterPlace, content: List<JSONObject>): List<JSONObject>? {
        val from = locate(id, content) ?: return null
        val block = find(id, content) ?: return null
        if (list(place.slot, content) == null || holder(place.slot, listOf(block)) != null) return null
        if (!holds(holder(place.slot, content)?.text("type"), block.text("type"))) return null
        val index = if (from.slot == place.slot && from.index < place.index) place.index - 1 else place.index
        val target = NewsletterPlace(place.slot, index)
        if (from == target) return null
        return remove(id, content)?.let { insert(block, target, it) }
    }

    fun update(id: String, props: JSONObject, content: List<JSONObject>): List<JSONObject>? {
        val place = locate(id, content) ?: return null
        val list = list(place.slot, content) ?: return null
        val next = list.mapIndexed { index, block ->
            if (index == place.index) block.changing("props", props) else block
        }
        return replacing(place.slot, next, content)
    }

    /** A copy goes right after the block, it and all it holds under names of their own. */
    fun duplicate(id: String, content: List<JSONObject>): Pair<List<JSONObject>, String>? {
        val place = locate(id, content) ?: return null
        val copy = copied(find(id, content) ?: return null)
        return insert(copy, place.copy(index = place.index + 1), content)?.let { it to id(copy) }
    }

    /**
     * One step earlier or later as the email is read: past its neighbour, then into the next column, then out of
     * what holds it. Null at the very start and end.
     */
    fun step(id: String, step: Int, content: List<JSONObject>): List<JSONObject>? {
        val place = locate(id, content) ?: return null
        val list = list(place.slot, content) ?: return null
        val isDown = step > 0
        if (place.index + step in list.indices) {
            return move(id, place.copy(index = place.index + if (isDown) 2 else -1), content)
        }
        val holder = holder(place.slot, content) ?: return null
        val around = locate(id(holder), content) ?: return null
        val slots = shown(holder).map { slot(holder, it) }
        val next = slots.indexOf(place.slot).takeIf { it >= 0 }?.let { slots.getOrNull(it + step) }
        if (next != null) {
            val end = if (isDown) 0 else list(next, content).orEmpty().size
            return move(id, NewsletterPlace(next, end), content)
        }
        return move(id, around.copy(index = around.index + if (isDown) 1 else 0), content)
    }

    /**
     * The places in the blocks right before and after this one that take it: how a block gets into a card, a
     * section or a column without a drag.
     */
    fun inside(id: String, content: List<JSONObject>): List<NewsletterInside> {
        val place = locate(id, content) ?: return emptyList()
        val list = list(place.slot, content) ?: return emptyList()
        val type = list[place.index].text("type")
        return buildList {
            for (step in listOf(-1, 1)) {
                val holder = list.getOrNull(place.index + step) ?: continue
                val container = holder.text("type")
                if (!holds(container, type)) continue
                val names = shown(holder)
                for ((index, name) in names.withIndex()) {
                    val end = if (step > 0) 0 else holder.obj("props").rows(name).size
                    val into = NewsletterPlace(slot(holder, name), end)
                    val column = if (names.size > 1) index + 1 else null
                    add(NewsletterInside(id(holder), container, step > 0, column, into))
                }
            }
        }
    }

    private fun replacing(slot: String, list: List<JSONObject>, content: List<JSONObject>): List<JSONObject> {
        if (slot == NewsletterPlace.ROOT) return list
        return content.map { block ->
            // Only what is on the way to the place is made anew.
            val name = held(block).firstOrNull { name ->
                slot(block, name) == slot || holder(slot, block.obj("props").rows(name)) != null
            } ?: return@map block
            val props = block.obj("props")
            val next = if (slot(block, name) == slot) list else replacing(slot, list, props.rows(name))
            block.changing("props", props.changing(name, JSONArray(next)))
        }
    }

    /** The same block, it and all it holds under names nothing else has. */
    fun copied(block: JSONObject): JSONObject {
        var props = block.obj("props").changing("id", block.text("type") + "-" + UUID.randomUUID())
        for (name in held(block)) props = props.changing(name, JSONArray(props.rows(name).map(::copied)))
        return block.changing("props", props)
    }
}

/** What undo and redo go back to. Typing into one block is one step until its writer pauses, not one a letter. */
internal data class NewsletterHistory<T>(
    val past: List<T> = emptyList(), val future: List<T> = emptyList(),
    private val source: String? = null, private val at: Long = 0,
) {
    /** `from` names what is being changed; null is a step of its own. */
    fun record(before: T, from: String?, now: Long): NewsletterHistory<T> {
        val same = from != null && from == source && now - at < PAUSE && past.isNotEmpty()
        return NewsletterHistory(if (same) past else (past + before).takeLast(LIMIT), emptyList(), from, now)
    }

    fun undone(now: T) = NewsletterHistory(past.dropLast(1), future + now)

    fun redone(now: T) = NewsletterHistory(past + now, future.dropLast(1))

    private companion object {
        const val LIMIT = 40
        const val PAUSE = 1_000L
    }
}
