package works.nessie.chat

/** The styles a new run takes: marks, and the link it continues when it stands inside one. */
data class DocsStyle(val marks: Set<DocsMark> = emptySet(), val href: String? = null, val element: Int = 1) {
    fun run(words: String): DocsInline =
        if (href == null) DocsInline.Text(words, marks) else DocsInline.Link(words, marks, href, element)

    /** Runs for what a person typed: a line break for every newline. */
    fun runs(input: String): List<DocsInline> {
        val result = mutableListOf<DocsInline>()
        input.split('\n').forEachIndexed { index, piece ->
            if (index > 0) result += DocsInline.LineBreak
            if (piece.isNotEmpty()) result += run(piece)
        }
        return result
    }
}

/** The characters a line shows, as the text fields count them (UTF-16 units). */
val List<DocsInline>.docsText: String get() = joinToString("") { it.words }

/** The run the character at [offset] belongs to, atoms included. */
fun List<DocsInline>.docsItem(offset: Int): DocsInline? {
    var position = 0
    for (item in this) {
        position += item.words.length
        if (offset < position) return item
    }
    return null
}

/** A range brought inside the line. */
private fun List<DocsInline>.docsRange(start: Int, end: Int): Pair<Int, Int> {
    val length = docsText.length
    val from = start.coerceIn(0, length)
    return from to end.coerceIn(from, length)
}

/**
 * These marks with one turned round. Inline code stands alone, as in the web editor: it takes the place of every
 * other mark, and none joins it.
 */
fun Set<DocsMark>.docsToggled(mark: DocsMark): Set<DocsMark> = when {
    mark in this -> this - mark
    mark == DocsMark.Code -> setOf(mark)
    DocsMark.Code in this -> this
    else -> this + mark
}

private fun DocsInline.docsMarked(mark: DocsMark, on: Boolean): DocsInline = when {
    (mark in marks) == on -> this
    on && mark == DocsMark.Code -> DocsInline.Text(words, setOf(mark))
    else -> styled(marks.docsToggled(mark))
}

/**
 * The marks every word of the range carries. Names, page links and line breaks take none and do not count. A caret
 * has the marks of the character before it, or of the first one at the start of the line.
 */
fun List<DocsInline>.docsMarks(from: Int, to: Int): Set<DocsMark> {
    val (start, end) = docsRange(from, to)
    if (start == end) return docsItem(maxOf(0, start - 1))?.marks ?: emptySet()
    var all: Set<DocsMark>? = null
    var position = 0
    for (item in this) {
        val here = position + item.words.length
        if (item.isWords && position < end && here > start) all = all?.intersect(item.marks) ?: item.marks
        position = here
    }
    return all ?: emptySet()
}

/** Splits the run that straddles [offset], so an edit there touches whole runs. An atom is never split. */
private fun MutableList<DocsInline>.cut(offset: Int) {
    var position = 0
    for (index in indices) {
        val item = this[index]
        val end = position + item.words.length
        if (item.isWords && offset > position && offset < end) {
            var at = offset - position
            if (item.words[at].isLowSurrogate()) at -= 1
            this[index] = item.replacingWords(item.words.substring(0, at))
            add(index + 1, item.replacingWords(item.words.substring(at)))
            return
        }
        position = end
    }
}

/** The styles of the character before [offset]; at the start of the line, those of the first character. */
private fun List<DocsInline>.styleBefore(offset: Int): DocsStyle {
    val length = docsText.length
    val item = if (length > 0) docsItem(if (offset > 0) offset - 1 else 0) else null
    if (item == null) return DocsStyle()
    if (item !is DocsInline.Link) return DocsStyle(item.marks)
    // A link continues only while the caret stands inside the text.
    return DocsStyle(item.marks, item.href.takeIf { offset in 1 until length }, item.element)
}

private fun MutableList<DocsInline>.consolidate() {
    val result = mutableListOf<DocsInline>()
    for (item in this) {
        val last = result.lastOrNull()
        if (last != null && last.isWords && last.signature == item.signature) {
            result[result.lastIndex] = last.replacingWords(last.words + item.words)
        } else {
            result += item
        }
    }
    clear()
    addAll(result)
}

/** A caret in the middle of an atom stands behind it: typing there never breaks a name or a link to a page. */
private fun List<DocsInline>.docsPlace(from: Int, to: Int): Pair<Int, Int> {
    val (start, end) = docsRange(from, to)
    if (start != end) return start to end
    var position = 0
    for (item in this) {
        val here = position + item.words.length
        if (!item.isWords && start > position && start < here) return here to here
        position = here
    }
    return start to end
}

private fun MutableList<DocsInline>.docsPut(runs: List<DocsInline>, from: Int, to: Int): Int {
    val (start, end) = docsPlace(from, to)
    cut(start)
    cut(end)
    var position = 0
    val before = mutableListOf<DocsInline>()
    val after = mutableListOf<DocsInline>()
    for (item in this) {
        val startHere = position
        val here = position + item.words.length
        position = here
        if (here > start && startHere < end && here > startHere) continue
        if (startHere >= end) after += item else before += item
    }
    clear()
    addAll(before + runs + after)
    consolidate()
    return before.docsText.length + runs.docsText.length
}

/**
 * Edits the line as a person typed: [input] takes the place of the range, in the styles of the text before it. An
 * atom the edit touches goes whole. [pending] replaces the marks of the text before it. Says where the caret stands
 * afterwards.
 */
fun MutableList<DocsInline>.docsReplace(from: Int, to: Int, input: String, pending: Set<DocsMark>? = null): Int {
    val before = styleBefore(docsRange(from, to).first)
    val style = when {
        pending == null -> before
        DocsMark.Code in pending -> DocsStyle(pending)
        else -> before.copy(marks = pending)
    }
    return docsPut(style.runs(input), from, to)
}

/** Puts a link to another page in place of the range. Says where the caret stands afterwards. */
fun MutableList<DocsInline>.docsWikilink(from: Int, to: Int, title: String, pageID: String): Int =
    docsPut(listOf(DocsInline.Wikilink(title, pageID)), from, to)

/** Turns a mark on for the words of the range, or off when every one of them already carries it. */
fun MutableList<DocsInline>.docsToggle(mark: DocsMark, from: Int, to: Int) {
    val (start, end) = docsRange(from, to)
    if (start == end) return
    val on = mark !in docsMarks(start, end)
    cut(start)
    cut(end)
    var position = 0
    for (index in indices) {
        val item = this[index]
        val here = position + item.words.length
        if (item.isWords && position < end && here > start) this[index] = item.docsMarked(mark, on)
        position = here
    }
    consolidate()
}

/** A link of the line, and where its words start and end. */
data class DocsLinkPlace(val href: String, val element: Int, val start: Int, val end: Int)

/** The link the caret or the whole range stands in, and all its words. The words after the caret count first. */
fun List<DocsInline>.docsLinkAround(from: Int, to: Int): DocsLinkPlace? {
    val (start, end) = docsRange(from, to)
    val links = mutableListOf<DocsLinkPlace>()
    var position = 0
    for (item in this) {
        val here = position + item.words.length
        if (item is DocsInline.Link) {
            val last = links.lastOrNull()
            if (last != null && last.element == item.element && last.href == item.href && last.end == position) {
                links[links.lastIndex] = last.copy(end = here)
            } else {
                links += DocsLinkPlace(item.href, item.element, position, here)
            }
        }
        position = here
    }
    val around = links.filter { it.start <= start && it.end >= end }
    return around.firstOrNull { it.end > start } ?: around.lastOrNull()
}

/** Gives the range a destination. Null takes it away, and the words keep their other styles. */
fun MutableList<DocsInline>.docsLink(from: Int, to: Int, href: String?) {
    val (start, end) = docsRange(from, to)
    if (start == end) return
    cut(start)
    cut(end)
    val element = docsNextLink
    var position = 0
    for (index in indices) {
        val item = this[index]
        val here = position + item.words.length
        val inside = item.isWords && position >= start && here <= end
        position = here
        if (!inside) continue
        if (href == null) {
            if (item is DocsInline.Link) this[index] = DocsInline.Text(item.words, item.marks)
        } else if (item is DocsInline.Link || DocsMark.Code !in item.marks) {
            this[index] = DocsInline.Link(item.words, item.marks, href, element)
        }
    }
    consolidate()
}

/**
 * Makes the line say [text], as a text field reports it: only the part that changed is replaced, so the styles,
 * links and names around it stay.
 */
fun MutableList<DocsInline>.docsType(text: String) {
    val old = docsText
    if (old == text) return
    val limit = minOf(old.length, text.length)
    var prefix = 0
    while (prefix < limit && old[prefix] == text[prefix]) prefix++
    // Never cut between the two halves of one character.
    if (prefix > 0 && old[prefix - 1].isHighSurrogate()) prefix--
    var suffix = 0
    while (suffix < limit - prefix && old[old.length - 1 - suffix] == text[text.length - 1 - suffix]) suffix++
    if (suffix > 0 && old[old.length - suffix].isLowSurrogate()) suffix--
    docsReplace(prefix, old.length - suffix, text.substring(prefix, text.length - suffix))
}
