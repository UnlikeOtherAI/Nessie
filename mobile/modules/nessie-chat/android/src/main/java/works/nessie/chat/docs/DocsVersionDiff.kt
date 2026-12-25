package works.nessie.chat

/**
 * One stretch of an old version compared with the current one: the text without what was added is the old version,
 * without what was removed it is the current one. [marks] is the formatting the words have: bold, heading-2, link.
 */
internal data class DocsChange(val kind: Kind, val text: String, val marks: String) {
    enum class Kind { Same, Removed, Added, Formatting }
}

/** The web's word-by-word comparison (`version-history-diff.ts`), answered as one text in reading order. */
internal object DocsVersionDiff {
    private class Token(val text: String, val marks: String)

    private class Step(val token: Token, val removed: Boolean = false, val added: Boolean = false,
        val format: Boolean = false)

    private const val MAX_CELLS = 1_000_000L
    private val words = Regex("\\s+|\\S+")

    fun changes(old: DocsContent, current: DocsContent): List<DocsChange> = compare(tokens(old), tokens(current))

    /** Two plain texts, such as two saved versions of a letter. */
    fun changes(old: String, current: String): List<DocsChange> {
        fun words(text: String) = mutableListOf<Token>().also { split(text, "", it) }
        return compare(words(old), words(current))
    }

    /** Words and the spaces between them. A Markdown body is compared as its own text, as on the web. */
    private fun tokens(content: DocsContent): List<Token> {
        val found = mutableListOf<Token>()
        val markdown = content.markdown
        if (markdown != null) split(markdown, "", found) else content.blocks.forEach { append(it, found) }
        while (found.firstOrNull()?.text == "\n") found.removeAt(0)
        while (found.lastOrNull()?.text == "\n") found.removeAt(found.size - 1)
        return found
    }

    private fun split(text: String, marks: String, found: MutableList<Token>) {
        words.findAll(text).forEach { found += Token(it.value, marks) }
    }

    private fun newline(found: MutableList<Token>) {
        val last = found.lastOrNull() ?: return
        if (!last.text.endsWith("\n")) found += Token("\n", "")
    }

    private fun append(items: List<DocsInline>, extra: List<String>, found: MutableList<Token>) {
        for (item in items) {
            if (item == DocsInline.LineBreak) {
                found += Token("\n", "")
                continue
            }
            val marks = DocsMark.nesting.filter { it in item.marks }.map { it.name.lowercase() }.toMutableList()
            if (item is DocsInline.Link) marks += "link"
            split(item.words, (marks + extra).joinToString("|"), found)
        }
    }

    private fun append(block: DocsBlock, found: MutableList<Token>) {
        newline(found)
        when (block) {
            is DocsBlock.Paragraph -> append(block.items, emptyList(), found)
            is DocsBlock.Heading -> append(block.items, listOf("heading-${block.level}"), found)
            is DocsBlock.Quote -> block.blocks.forEach { append(it, found) }
            is DocsBlock.ListBlock -> for (item in block.items) {
                newline(found)
                found += Token("• ", item.checked?.let { if (it) "done" else "open" }.orEmpty())
                item.blocks.forEachIndexed { index, inner ->
                    // The item's own line follows its bullet; what sits inside it starts a new one.
                    if (index == 0 && inner is DocsBlock.Paragraph) {
                        append(inner.items, emptyList(), found)
                    } else {
                        append(inner, found)
                    }
                }
            }
            is DocsBlock.Code -> split(block.text, "code", found)
            is DocsBlock.Table -> block.rows.forEach { row ->
                row.forEach { cell -> cell.blocks.forEach { append(it, found) } }
            }
            is DocsBlock.Image ->
                found += Token(block.alternate.ifEmpty { block.source }, "image:${block.source}")
            is DocsBlock.Unsupported -> split(block.text, "", found)
            DocsBlock.Rule, is DocsBlock.Embed -> Unit
        }
        newline(found)
    }

    private fun steps(old: List<Token>, new: List<Token>): List<Step> {
        if (old.size.toLong() * new.size > MAX_CELLS) {
            return old.map { Step(it, removed = true) } + new.map { Step(it, added = true) }
        }
        val columns = new.size + 1
        val lengths = IntArray((old.size + 1) * columns)
        for (oldIndex in old.indices.reversed()) {
            for (newIndex in new.indices.reversed()) {
                val cell = oldIndex * columns + newIndex
                lengths[cell] = if (old[oldIndex].text == new[newIndex].text) {
                    1 + lengths[cell + columns + 1]
                } else {
                    maxOf(lengths[cell + columns], lengths[cell + 1])
                }
            }
        }
        val found = mutableListOf<Step>()
        var oldIndex = 0
        var newIndex = 0
        while (oldIndex < old.size || newIndex < new.size) {
            val before = old.getOrNull(oldIndex)
            val after = new.getOrNull(newIndex)
            if (before != null && after != null && before.text == after.text) {
                found += Step(after, format = before.marks != after.marks)
                oldIndex++
                newIndex++
            } else if (before != null && (after == null ||
                    lengths[(oldIndex + 1) * columns + newIndex] >= lengths[oldIndex * columns + newIndex + 1])
            ) {
                found += Step(before, removed = true)
                oldIndex++
            } else if (after != null) {
                found += Step(after, added = true)
                newIndex++
            }
        }
        return found
    }

    /**
     * Words side by side that changed in the same way are one passage. A space between two of them that both
     * versions have belongs to the passage, so a rewritten sentence is not cut into single words.
     */
    private fun compare(old: List<Token>, new: List<Token>): List<DocsChange> {
        val found = mutableListOf<DocsChange>()
        val removed = mutableListOf<Token>()
        val added = mutableListOf<Token>()
        var space: Token? = null
        fun add(kind: DocsChange.Kind, token: Token) {
            val last = found.lastOrNull()
            if (last != null && last.kind == kind && last.marks == token.marks) {
                found[found.lastIndex] = last.copy(text = last.text + token.text)
            } else {
                found += DocsChange(kind, token.text, token.marks)
            }
        }
        fun close() {
            removed.forEach { add(DocsChange.Kind.Removed, it) }
            added.forEach { add(DocsChange.Kind.Added, it) }
            removed.clear()
            added.clear()
            space?.let { add(DocsChange.Kind.Same, it) }
            space = null
        }
        fun change(token: Token, own: MutableList<Token>, other: List<Token>) {
            val kept = space
            if (kept != null && other.isNotEmpty()) {
                removed += kept
                added += kept
                space = null
            } else if (kept != null) {
                close()
            }
            own += token
        }
        for (step in steps(old, new)) {
            val text = step.token.text
            val isPassage = removed.isNotEmpty() || added.isNotEmpty()
            when {
                step.removed -> change(step.token, removed, added)
                step.added -> change(step.token, added, removed)
                isPassage && space == null && '\n' !in text && text.isBlank() -> space = step.token
                else -> {
                    close()
                    add(if (step.format) DocsChange.Kind.Formatting else DocsChange.Kind.Same, step.token)
                }
            }
        }
        close()
        return found
    }
}
