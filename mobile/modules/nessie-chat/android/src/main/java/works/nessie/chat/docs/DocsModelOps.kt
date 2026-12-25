package works.nessie.chat

/** What a line can be turned into, or what can be added below one. */
enum class DocsLineKind {
    Paragraph, Heading1, Heading2, Heading3, BulletList, NumberedList, TaskList, Quote, Code, Table, Rule;

    val headingLevel: Int?
        get() = when (this) {
            Heading1 -> 1
            Heading2 -> 2
            Heading3 -> 3
            else -> null
        }

    val isList: Boolean get() = this == BulletList || this == NumberedList || this == TaskList

    /** An empty block of this kind. */
    val block: DocsBlock
        get() {
            val empty = DocsBlock.Paragraph(emptyList())
            return when (this) {
                Paragraph -> empty
                Heading1, Heading2, Heading3 -> DocsBlock.Heading(headingLevel ?: 1, emptyList())
                BulletList, NumberedList, TaskList -> {
                    val item = DocsListItem(if (this == TaskList) false else null, listOf(empty))
                    DocsBlock.ListBlock(this == NumberedList, 1, this == TaskList, listOf(item))
                }
                Quote -> DocsBlock.Quote(listOf(empty))
                Code -> DocsBlock.Code("", "")
                Table -> DocsBlock.Table(
                    listOf(true, false).map { header ->
                        List(2) { DocsTableCell(listOf(empty), header) }
                    },
                )
                Rule -> DocsBlock.Rule
            }
        }

    /** The way from a new block of this kind to the line a person types in. */
    val entry: List<Int>
        get() = when (this) {
            BulletList, NumberedList, TaskList -> listOf(0, 0)
            Quote -> listOf(0)
            Table -> listOf(0, 0, 0)
            else -> emptyList()
        }
}

/** Where a line that opens a list item stands. */
data class DocsItemPlace(val list: List<Int>, val item: Int, val ordered: Boolean, val tasks: Boolean)

/** Set when the line is the first block of a list item. */
fun List<DocsBlock>.docsItemPlace(path: List<Int>): DocsItemPlace? {
    if (path.size < 3 || path.last() != 0) return null
    val list = path.dropLast(2)
    val block = docsBlock(list) as? DocsBlock.ListBlock ?: return null
    return DocsItemPlace(list, path[path.size - 2], block.ordered, block.tasks)
}

private fun MutableList<DocsBlock>.changeList(path: List<Int>, change: (DocsBlock.ListBlock) -> DocsBlock.ListBlock) {
    docsSiblings<Unit>(path) { blocks, index ->
        val list = blocks[index] as? DocsBlock.ListBlock
        if (list != null) blocks[index] = change(list)
    }
}

private fun MutableList<DocsBlock>.replaceBlock(path: List<Int>, block: DocsBlock) {
    docsSiblings<Unit>(path) { blocks, index -> blocks[index] = block }
}

/** Changes the runs of a paragraph or heading. */
fun MutableList<DocsBlock>.docsRuns(path: List<Int>, change: (MutableList<DocsInline>) -> Unit) {
    docsSiblings<Unit>(path) { blocks, index ->
        when (val block = blocks[index]) {
            is DocsBlock.Paragraph -> blocks[index] = DocsBlock.Paragraph(block.items.toMutableList().also(change))
            is DocsBlock.Heading ->
                blocks[index] = DocsBlock.Heading(block.level, block.items.toMutableList().also(change))
            else -> Unit
        }
    }
}

/** The kinds the line has, as the web editor's buttons show them: a line of a list can be in a quote too. */
fun List<DocsBlock>.docsKinds(path: List<Int>): Set<DocsLineKind> = buildSet {
    when (val block = docsBlock(path)) {
        is DocsBlock.Heading -> DocsLineKind.entries.firstOrNull { it.headingLevel == block.level }?.let { add(it) }
        is DocsBlock.Code -> add(DocsLineKind.Code)
        else -> Unit
    }
    docsItemPlace(path)?.let { place ->
        add(
            when {
                place.tasks -> DocsLineKind.TaskList
                place.ordered -> DocsLineKind.NumberedList
                else -> DocsLineKind.BulletList
            },
        )
    }
    if (path.size > 1 && docsBlock(path.dropLast(1)) is DocsBlock.Quote) add(DocsLineKind.Quote)
}

fun MutableList<DocsBlock>.docsType(path: List<Int>, text: String) {
    val block = docsBlock(path)
    if (block is DocsBlock.Code) {
        replaceBlock(path, DocsBlock.Code(block.language, text))
    } else {
        docsRuns(path) { it.docsType(text) }
    }
}

/** Takes one item out of its list, leaving its blocks where the list was split. Says where the line now is. */
private fun MutableList<DocsBlock>.lift(place: DocsItemPlace): List<Int> {
    val position = docsSiblings(place.list) { blocks, index ->
        val list = blocks[index] as? DocsBlock.ListBlock
        if (list == null || place.item !in list.items.indices) {
            null
        } else {
            val before = list.items.subList(0, place.item)
            val after = list.items.subList(place.item + 1, list.items.size)
            val replacement = mutableListOf<DocsBlock>()
            if (before.isNotEmpty()) replacement += list.copy(items = before.toList())
            val at = index + replacement.size
            replacement += list.items[place.item].blocks
            if (after.isNotEmpty()) {
                val next = if (list.ordered) list.start + place.item + 1 else 1
                replacement += list.copy(start = next, items = after.toList())
            }
            blocks.removeAt(index)
            blocks.addAll(index, replacement)
            at
        }
    } ?: return place.list + place.item + 0
    return place.list.dropLast(1) + position
}

/** Joins the list at [path] with a like neighbour before and after it. Says where its first item went. */
private fun MutableList<DocsBlock>.join(path: List<Int>): Pair<List<Int>, Int> {
    val joined = docsSiblings(path) { blocks, index ->
        fun merge(first: Int): Boolean {
            val one = blocks.getOrNull(first) as? DocsBlock.ListBlock ?: return false
            val two = blocks.getOrNull(first + 1) as? DocsBlock.ListBlock ?: return false
            if (one.ordered != two.ordered || one.tasks != two.tasks) return false
            blocks[first] = one.copy(items = one.items + two.items)
            blocks.removeAt(first + 1)
            return true
        }
        var position = index
        var item = 0
        val earlier = (blocks.getOrNull(index - 1) as? DocsBlock.ListBlock)?.items?.size ?: 0
        if (merge(index - 1)) {
            position -= 1
            item = earlier
        }
        merge(position)
        position to item
    } ?: return path to 0
    return (path.dropLast(1) + joined.first) to joined.second
}

/** Turns a text line into another kind, as the web editor's style menu does. Says where the line is afterwards. */
fun MutableList<DocsBlock>.docsSetKind(path: List<Int>, kind: DocsLineKind): List<Int> {
    val runs = when (val block = docsBlock(path)) {
        is DocsBlock.Paragraph -> block.items
        is DocsBlock.Heading -> block.items
        is DocsBlock.Code -> DocsStyle().runs(block.text)
        else -> return path
    }
    val place = docsItemPlace(path)
    if (kind.isList) return makeList(path, kind, runs, place)
    if (kind == DocsLineKind.Quote) return quote(path, place)
    if (kind == DocsLineKind.Table || kind == DocsLineKind.Rule) return path
    val target = place?.let { lift(it) } ?: path
    val level = kind.headingLevel
    val next = when {
        level != null -> DocsBlock.Heading(level, runs)
        kind == DocsLineKind.Code -> DocsBlock.Code("", runs.docsText)
        else -> DocsBlock.Paragraph(runs)
    }
    replaceBlock(target, next)
    return target
}

private fun MutableList<DocsBlock>.makeList(
    path: List<Int>, kind: DocsLineKind, runs: List<DocsInline>, place: DocsItemPlace?,
): List<Int> {
    val ordered = kind == DocsLineKind.NumberedList
    val tasks = kind == DocsLineKind.TaskList
    if (place == null) {
        val item = DocsListItem(if (tasks) false else null, listOf(DocsBlock.Paragraph(runs)))
        replaceBlock(path, DocsBlock.ListBlock(ordered, 1, tasks, listOf(item)))
        val (list, at) = join(path)
        return list + at + 0
    }
    // The kind a list already is takes the item out of it.
    if (place.ordered == ordered && place.tasks == tasks) return lift(place)
    changeList(place.list) { list ->
        val items = list.items.map { it.copy(checked = if (tasks) it.checked ?: false else null) }
        DocsBlock.ListBlock(ordered, if (ordered) list.start else 1, tasks, items)
    }
    return path
}

private fun MutableList<DocsBlock>.quote(path: List<Int>, place: DocsItemPlace?): List<Int> {
    val parent = path.dropLast(1)
    val inner = if (parent.isEmpty()) null else docsBlock(parent) as? DocsBlock.Quote
    if (inner != null) {
        docsSiblings<Unit>(parent) { blocks, index ->
            blocks.removeAt(index)
            blocks.addAll(index, inner.blocks)
        }
        return parent.dropLast(1) + (parent.last() + path.last())
    }
    val target = place?.let { lift(it) } ?: path
    docsSiblings<Unit>(target) { blocks, index -> blocks[index] = DocsBlock.Quote(listOf(blocks[index])) }
    return target + 0
}

/** Adds an empty block after the line. A list kind inside such a list adds an item. Says where to type. */
fun MutableList<DocsBlock>.docsInsert(path: List<Int>, kind: DocsLineKind): List<Int> {
    if (path.isEmpty()) {
        add(kind.block)
        return listOf(size - 1) + kind.entry
    }
    val place = if (kind.isList) docsItemPlace(path) else null
    if (place != null && place.ordered == (kind == DocsLineKind.NumberedList) &&
        place.tasks == (kind == DocsLineKind.TaskList)
    ) {
        changeList(place.list) { list ->
            val item = DocsListItem(if (list.tasks) false else null, listOf(DocsBlock.Paragraph(emptyList())))
            val items = list.items.toMutableList()
            items.add(minOf(place.item + 1, items.size), item)
            list.copy(items = items)
        }
        return place.list + (place.item + 1) + 0
    }
    docsSiblings<Unit>(path) { blocks, index -> blocks.add(index + 1, kind.block) }
    return path.dropLast(1) + (path.last() + 1) + kind.entry
}

private fun <T> MutableList<T>.swap(first: Int, second: Int) {
    val kept = this[first]
    this[first] = this[second]
    this[second] = kept
}

/** Moves an item among its list, or a block among its neighbours. Says where it went. */
fun MutableList<DocsBlock>.docsMove(path: List<Int>, step: Int): List<Int> {
    val place = docsItemPlace(path)
    if (place != null) {
        val target = place.item + step
        var moved = false
        changeList(place.list) { list ->
            if (target !in list.items.indices) {
                list
            } else {
                moved = true
                list.copy(items = list.items.toMutableList().also { it.swap(place.item, target) })
            }
        }
        return if (moved) place.list + target + 0 else path
    }
    val moved = docsSiblings(path) { blocks, index ->
        val fits = index + step in blocks.indices
        if (fits) blocks.swap(index, index + step)
        fits
    }
    if (moved != true) return path
    docsPrune()
    return path.dropLast(1) + (path.last() + step)
}

/** Puts an item under the one before it. */
fun MutableList<DocsBlock>.docsIndent(path: List<Int>): List<Int> {
    val place = docsItemPlace(path) ?: return path
    if (place.item == 0) return path
    var tail: List<Int>? = null
    changeList(place.list) { list ->
        val items = list.items.toMutableList()
        val item = items.removeAt(place.item)
        val above = items[place.item - 1].blocks.toMutableList()
        val nested = above.lastOrNull() as? DocsBlock.ListBlock
        if (nested != null && nested.ordered == list.ordered && nested.tasks == list.tasks) {
            above[above.lastIndex] = nested.copy(items = nested.items + item)
            tail = listOf(above.lastIndex, nested.items.size, 0)
        } else {
            above.add(DocsBlock.ListBlock(list.ordered, 1, list.tasks, listOf(item)))
            tail = listOf(above.lastIndex, 0, 0)
        }
        items[place.item - 1] = items[place.item - 1].copy(blocks = above)
        list.copy(items = items)
    }
    val found = tail ?: return path
    return place.list + (place.item - 1) + found
}

/** Moves an item out one level; an item of the outermost list leaves the list. */
fun MutableList<DocsBlock>.docsOutdent(path: List<Int>): List<Int> {
    val place = docsItemPlace(path) ?: return path
    // The list itself sits in an item of another list.
    if (place.list.size < 3) return lift(place)
    val outer = place.list.dropLast(2)
    val outerList = docsBlock(outer) as? DocsBlock.ListBlock ?: return lift(place)
    val parent = place.list[place.list.size - 2]
    var taken: DocsListItem? = null
    changeList(place.list) { list ->
        val items = list.items.toMutableList()
        if (place.item in items.indices) taken = items.removeAt(place.item)
        list.copy(items = items)
    }
    val item = taken ?: return path
    changeList(outer) { list ->
        val items = list.items.toMutableList()
        val tick = if (outerList.tasks) item.checked ?: false else null
        items.add(minOf(parent + 1, items.size), item.copy(checked = tick))
        list.copy(items = items)
    }
    docsPrune()
    return outer + (parent + 1) + 0
}

/** Removes the line. A line that opens a list item takes the whole item with it. */
fun MutableList<DocsBlock>.docsDelete(path: List<Int>) {
    val place = docsItemPlace(path)
    if (place != null) {
        changeList(place.list) { list -> list.copy(items = list.items.filterIndexed { at, _ -> at != place.item }) }
    } else {
        docsSiblings(path) { blocks, index -> blocks.removeAt(index) }
    }
    docsPrune()
}

fun MutableList<DocsBlock>.docsCheck(path: List<Int>) {
    val place = docsItemPlace(path) ?: return
    changeList(place.list) { list ->
        val items = list.items.mapIndexed { at, item ->
            if (at == place.item && item.checked != null) item.copy(checked = !item.checked) else item
        }
        list.copy(items = items)
    }
}
