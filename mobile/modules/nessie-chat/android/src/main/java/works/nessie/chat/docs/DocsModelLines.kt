package works.nessie.chat

/** What stands before a line that opens a list item. */
sealed class DocsMarker {
    data object None : DocsMarker()
    data object Bullet : DocsMarker()
    data class Number(val value: Int) : DocsMarker()
    data class Task(val checked: Boolean) : DocsMarker()
}

/** One row of the editor: a block with no blocks of its own, or a table standing above its cells. */
data class DocsEditorLine(
    /** Where the block is: a quote adds a child index, a list an item and a block, a table a row, cell and block. */
    val path: List<Int>,
    val block: DocsBlock,
    val depth: Int = 0,
    val marker: DocsMarker = DocsMarker.None,
    val quoted: Boolean = false,
    /** The row and column of the cell the line is in, counted from one. */
    val row: Int? = null,
    val column: Int? = null,
) {
    /** Text a person can type over. */
    val isText: Boolean
        get() = block is DocsBlock.Paragraph || block is DocsBlock.Heading || block is DocsBlock.Code

    /** What the text field of the line holds. */
    val text: String get() = if (block is DocsBlock.Code) block.text else block.words
}

val List<DocsBlock>.docsLines: List<DocsEditorLine>
    get() = linesUnder(DocsEditorLine(emptyList(), DocsBlock.Rule))

private fun List<DocsBlock>.linesUnder(context: DocsEditorLine): List<DocsEditorLine> =
    flatMapIndexed { index, block ->
        val here = context.copy(
            path = context.path + index, block = block,
            marker = if (index == 0) context.marker else DocsMarker.None,
        )
        when (block) {
            is DocsBlock.Quote -> block.blocks.linesUnder(here.copy(quoted = true))
            is DocsBlock.ListBlock -> block.items.flatMapIndexed { number, item ->
                val marker = item.checked?.let { DocsMarker.Task(it) }
                    ?: if (block.ordered) DocsMarker.Number(block.start + number) else DocsMarker.Bullet
                item.blocks.linesUnder(
                    here.copy(path = here.path + number, depth = context.depth + 1, marker = marker),
                )
            }
            is DocsBlock.Table -> listOf(here) + block.rows.flatMapIndexed { row, cells ->
                cells.flatMapIndexed { column, cell ->
                    cell.blocks.linesUnder(
                        here.copy(
                            path = here.path + row + column, marker = DocsMarker.None, row = row + 1,
                            column = column + 1,
                        ),
                    )
                }
            }
            else -> listOf(here)
        }
    }

fun List<DocsBlock>.docsBlock(path: List<Int>): DocsBlock? {
    val index = path.firstOrNull() ?: return null
    val block = getOrNull(index) ?: return null
    if (path.size == 1) return block
    val rest = path.drop(1)
    return when (block) {
        is DocsBlock.Quote -> block.blocks.docsBlock(rest)
        is DocsBlock.ListBlock -> block.items.getOrNull(rest[0])?.blocks?.docsBlock(rest.drop(1))
        is DocsBlock.Table ->
            if (rest.size > 2) {
                block.rows.getOrNull(rest[0])?.getOrNull(rest[1])?.blocks?.docsBlock(rest.drop(2))
            } else {
                null
            }
        else -> null
    }
}

/** Runs [change] on the blocks that hold the one at [path], with its place among them. */
fun <T> MutableList<DocsBlock>.docsSiblings(path: List<Int>, change: (MutableList<DocsBlock>, Int) -> T): T? {
    val index = path.firstOrNull() ?: return null
    if (index !in indices) return null
    if (path.size == 1) return change(this, index)
    val rest = path.drop(1)
    return when (val block = this[index]) {
        is DocsBlock.Quote -> {
            val blocks = block.blocks.toMutableList()
            val result = blocks.docsSiblings(rest, change)
            this[index] = DocsBlock.Quote(blocks)
            result
        }
        is DocsBlock.ListBlock -> {
            val item = block.items.getOrNull(rest[0]) ?: return null
            val blocks = item.blocks.toMutableList()
            val result = blocks.docsSiblings(rest.drop(1), change)
            val items = block.items.toMutableList()
            items[rest[0]] = item.copy(blocks = blocks)
            this[index] = block.copy(items = items)
            result
        }
        is DocsBlock.Table -> {
            if (rest.size <= 2) return null
            val cell = block.rows.getOrNull(rest[0])?.getOrNull(rest[1]) ?: return null
            val blocks = cell.blocks.toMutableList()
            val result = blocks.docsSiblings(rest.drop(2), change)
            val rows = block.rows.map { it.toMutableList() }
            rows[rest[0]][rest[1]] = cell.copy(blocks = blocks)
            this[index] = DocsBlock.Table(rows)
            result
        }
        else -> null
    }
}

/**
 * Drops containers an edit left empty, and keeps what the web editor requires: an item opens with a text block and
 * a cell holds at least one.
 */
fun MutableList<DocsBlock>.docsPrune() {
    val kept = mapNotNull { block ->
        when (block) {
            is DocsBlock.Quote -> {
                val blocks = block.blocks.pruned()
                if (blocks.isEmpty()) null else DocsBlock.Quote(blocks)
            }
            is DocsBlock.ListBlock -> {
                val items = block.items.mapNotNull { item ->
                    val blocks = item.blocks.pruned()
                    when {
                        blocks.isEmpty() -> null
                        blocks.first().isTextBlock -> item.copy(blocks = blocks)
                        else -> item.copy(blocks = listOf(DocsBlock.Paragraph(emptyList())) + blocks)
                    }
                }
                if (items.isEmpty()) null else block.copy(items = items)
            }
            is DocsBlock.Table -> {
                val rows = block.rows.filter { it.isNotEmpty() }.map { row ->
                    row.map { cell ->
                        val blocks = cell.blocks.pruned()
                        cell.copy(blocks = blocks.ifEmpty { listOf(DocsBlock.Paragraph(emptyList())) })
                    }
                }
                if (rows.isEmpty()) null else DocsBlock.Table(rows)
            }
            else -> block
        }
    }
    clear()
    addAll(kept)
}

private fun List<DocsBlock>.pruned(): List<DocsBlock> = toMutableList().also { it.docsPrune() }
