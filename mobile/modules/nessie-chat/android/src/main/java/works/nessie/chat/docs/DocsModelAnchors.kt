package works.nessie.chat

import kotlin.math.abs

/**
 * Where a note belongs: the words it was made on, what stood around them, and how far into the text they were.
 * The rules are those of `packages/schemas/src/kb-anchor.ts`. Every number counts UTF-16 units, as the web does.
 */
data class DocsAnchor(
    val quote: String, val prefix: String = "", val suffix: String = "", val startOffset: Int = 0,
) {
    companion object {
        /** How much of the text on each side is kept with the words. */
        const val CONTEXT = 32
    }
}

/**
 * The text of a document as one string with nothing between its blocks, and where in it every line stands.
 * A line break is shown as one character of its line and is none of this text.
 */
class DocsPassages(blocks: List<DocsBlock>) {
    /** [shown] and [start] are where the piece starts in its line and in the whole text. */
    private class Piece(val shown: Int, val start: Int, val length: Int)

    private val written = StringBuilder()
    private val lines = mutableMapOf<List<Int>, List<Piece>>()
    private val text: String

    init {
        read(blocks, emptyList())
        text = written.toString()
    }

    private fun read(blocks: List<DocsBlock>, path: List<Int>) {
        blocks.forEachIndexed { index, block ->
            val here = path + index
            when (block) {
                is DocsBlock.Paragraph -> line(block.items, here)
                is DocsBlock.Heading -> line(block.items, here)
                is DocsBlock.Quote -> read(block.blocks, here)
                is DocsBlock.ListBlock ->
                    block.items.forEachIndexed { number, item -> read(item.blocks, here + number) }
                is DocsBlock.Table -> block.rows.forEachIndexed { row, cells ->
                    cells.forEachIndexed { column, cell -> read(cell.blocks, here + row + column) }
                }
                is DocsBlock.Code -> written.append(block.text)
                is DocsBlock.Unsupported -> written.append(block.text)
                is DocsBlock.Image, DocsBlock.Rule, is DocsBlock.Embed -> Unit
            }
        }
    }

    private fun line(items: List<DocsInline>, path: List<Int>) {
        val pieces = mutableListOf<Piece>()
        var shown = 0
        for (item in items) {
            val words = item.words
            if (item != DocsInline.LineBreak && words.isNotEmpty()) {
                pieces += Piece(shown, written.length, words.length)
                written.append(words)
            }
            shown += words.length
        }
        lines[path] = pieces
    }

    /**
     * The words selected in a line. Of words that run over a line break it takes those before it, because no note
     * is found again across one. Null when nothing but blanks is left.
     */
    fun anchor(path: List<Int>, from: Int, to: Int): DocsAnchor? {
        val covered = lines[path].orEmpty().filter { it.shown < to && it.shown + it.length > from }
        val first = covered.firstOrNull() ?: return null
        var last = first
        for (piece in covered.drop(1)) {
            if (piece.shown != last.shown + last.length) break
            last = piece
        }
        val start = first.start + maxOf(0, from - first.shown)
        val end = last.start + minOf(last.length, to - last.shown)
        val quote = text.substring(start, end)
        if (quote.isBlank()) return null
        return DocsAnchor(
            quote, prefix = around(maxOf(0, start - DocsAnchor.CONTEXT), start),
            suffix = around(end, minOf(text.length, end + DocsAnchor.CONTEXT)), startOffset = start,
        )
    }

    /** A stretch beside the words, without half an emoji at the end that was cut. */
    private fun around(start: Int, end: Int): String {
        val from = if (start < end && start > 0 && text[start].isLowSurrogate()) start + 1 else start
        val to = if (from < end && end < text.length && text[end - 1].isHighSurrogate()) end - 1 else end
        return text.substring(from, to)
    }

    /**
     * Where the words of a note are now: where most of what stood around them still does, and of those places the
     * nearest to where they were. Null when the words are gone.
     */
    fun find(anchor: DocsAnchor): IntRange? {
        if (anchor.quote.isEmpty()) return null
        var best = -1
        var bestScore = -1
        var place = text.indexOf(anchor.quote)
        while (place >= 0) {
            val before = anchor.prefix.isNotEmpty() && text.startsWith(anchor.prefix, place - anchor.prefix.length)
            val after = anchor.suffix.isNotEmpty() && text.startsWith(anchor.suffix, place + anchor.quote.length)
            val score = (if (before) 2 else 0) + (if (after) 2 else 0)
            val isCloser = abs(place - anchor.startOffset) < abs(best - anchor.startOffset)
            if (score > bestScore || (score == bestScore && isCloser)) {
                best = place
                bestScore = score
            }
            place = text.indexOf(anchor.quote, place + 1)
        }
        return if (best < 0) null else best until best + anchor.quote.length
    }

    /** The part of every line that a stretch of the text covers, in the characters the line shows. */
    fun shown(range: IntRange): Map<List<Int>, IntRange> = buildMap {
        for ((path, pieces) in lines) {
            val covered = pieces.filter { it.start <= range.last && it.start + it.length > range.first }
            if (covered.isEmpty()) continue
            val first = covered.first()
            val last = covered.last()
            val start = first.shown + maxOf(0, range.first - first.start)
            put(path, start until last.shown + minOf(last.length, range.last + 1 - last.start))
        }
    }
}
