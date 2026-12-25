package works.nessie.chat

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer

/** The part of MessagePack that Fish's call socket speaks: maps with text keys, lists, text, bytes, numbers,
 * booleans and nil. Nothing larger than one bounded frame is read. */
internal object VoiceMsgPack {
    const val MAX_FRAME = 131_072
    private const val MAX_ENTRIES = 32
    private const val MAX_DEPTH = 4

    fun encode(value: Any?): ByteArray = ByteArrayOutputStream().also { write(value, it) }.toByteArray()

    /** Throws for anything this app does not read, a frame cut short included. */
    fun decode(bytes: ByteArray): Any? {
        require(bytes.size <= MAX_FRAME)
        val input = ByteBuffer.wrap(bytes)
        return read(input, 0).also { require(!input.hasRemaining()) }
    }

    /** The leading bytes one kind of value uses for each size of its length. */
    private class Kind(val word: Int, val long: Int, val byte: Int? = null, val fix: Int? = null, val fixMax: Int = 0)

    private val TEXT = Kind(0xda, 0xdb, byte = 0xd9, fix = 0xa0, fixMax = 31)
    private val BYTES = Kind(0xc5, 0xc6, byte = 0xc4)
    private val MAP = Kind(0xde, 0xdf, fix = 0x80, fixMax = 15)
    private val LIST = Kind(0xdc, 0xdd, fix = 0x90, fixMax = 15)

    private fun write(value: Any?, out: ByteArrayOutputStream) {
        when (value) {
            is String -> value.encodeToByteArray().let { header(it.size, TEXT, out); out.write(it) }
            is ByteArray -> { header(value.size, BYTES, out); out.write(value) }
            is Boolean -> out.write(if (value) 0xc3 else 0xc2)
            is Int -> if (value in 0..127) out.write(value) else { out.write(0xd3); big(value.toLong(), 8, out) }
            is Map<*, *> -> {
                header(value.size, MAP, out)
                for ((key, held) in value) { write(key, out); write(held, out) }
            }
            is List<*> -> { header(value.size, LIST, out); value.forEach { write(it, out) } }
            else -> out.write(0xc0)
        }
    }

    private fun header(count: Int, kind: Kind, out: ByteArrayOutputStream) {
        when {
            kind.fix != null && count <= kind.fixMax -> out.write(kind.fix or count)
            kind.byte != null && count <= 0xff -> { out.write(kind.byte); out.write(count) }
            count <= 0xffff -> { out.write(kind.word); big(count.toLong(), 2, out) }
            else -> { out.write(kind.long); big(count.toLong(), 4, out) }
        }
    }

    private fun big(value: Long, width: Int, out: ByteArrayOutputStream) {
        for (shift in (width - 1) * 8 downTo 0 step 8) out.write((value ushr shift).toInt() and 0xff)
    }

    private fun read(input: ByteBuffer, depth: Int): Any? {
        require(depth <= MAX_DEPTH)
        return when (val head = input.get().toInt() and 0xff) {
            in 0x00..0x7f -> head.toLong()
            in 0xe0..0xff -> head.toByte().toLong()
            in 0x80..0x8f -> map(input, head and 0x0f, depth)
            in 0x90..0x9f -> list(input, head and 0x0f, depth)
            in 0xa0..0xbf -> take(input, head and 0x1f).decodeToString()
            0xc0 -> null
            0xc2 -> false
            0xc3 -> true
            in 0xca..0xd3 -> scalar(input, head)
            else -> sized(input, head, depth)
        }
    }

    private fun scalar(input: ByteBuffer, head: Int): Any = when (head) {
        0xca -> input.float.toDouble()
        0xcb -> input.double
        0xcc -> input.get().toLong() and 0xff
        0xcd -> input.short.toLong() and 0xffff
        0xce -> input.int.toLong() and 0xffffffffL
        0xd0 -> input.get().toLong()
        0xd1 -> input.short.toLong()
        0xd2 -> input.int.toLong()
        else -> input.long
    }

    /** Bytes, text, lists and maps whose length follows the leading byte. */
    private fun sized(input: ByteBuffer, head: Int, depth: Int): Any = when (head) {
        in 0xc4..0xc6 -> take(input, length(input, 1 shl (head - 0xc4)))
        in 0xd9..0xdb -> take(input, length(input, 1 shl (head - 0xd9))).decodeToString()
        0xdc, 0xdd -> list(input, length(input, if (head == 0xdc) 2 else 4), depth)
        0xde, 0xdf -> map(input, length(input, if (head == 0xde) 2 else 4), depth)
        else -> throw IllegalArgumentException("Unread frame")
    }

    private fun length(input: ByteBuffer, width: Int): Int {
        var value = 0L
        repeat(width) { value = (value shl 8) or (input.get().toLong() and 0xff) }
        require(value <= MAX_FRAME)
        return value.toInt()
    }

    private fun take(input: ByteBuffer, count: Int): ByteArray {
        require(count <= input.remaining())
        return ByteArray(count).also { input.get(it) }
    }

    private fun list(input: ByteBuffer, count: Int, depth: Int): List<Any?> {
        require(count <= MAX_ENTRIES)
        return List(count) { read(input, depth + 1) }
    }

    private fun map(input: ByteBuffer, count: Int, depth: Int): Map<String, Any?> {
        require(count <= MAX_ENTRIES)
        val held = LinkedHashMap<String, Any?>()
        repeat(count) { held[read(input, depth + 1) as String] = read(input, depth + 1) }
        return held
    }
}
