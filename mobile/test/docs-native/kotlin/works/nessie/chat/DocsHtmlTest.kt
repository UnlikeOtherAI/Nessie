package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * The Kotlin document readers and writers on the cases the Swift reader shares
 * (`mobile/test/docs-native/cases.txt`). `run.mjs` adds this folder to the module's unit tests.
 */
class DocsHtmlTest {
    @Test fun copiedLinksKeepTeamPathAndOnlyTheItemsOwnQuery() {
        val home = "https://example.test/sales/?from=home#top"
        for (path in listOf("/knowledge-base/tables/t?view=v", "/knowledge-base/spaces/a%2Fb?folder=p")) {
            assertEquals("https://example.test/sales$path", DocsPlace.teamLink(home, path))
            assertEquals("https://example.test$path", DocsPlace.teamLink("https://example.test", path))
        }
    }

    /** A change made before writing: to the line at [line] of the editor, or to its characters [from] to [to]. */
    private data class Edit(val verb: String, val line: Int, val from: Int, val to: Int, val words: String)

    private data class Example(
        val name: String, val body: String, val expected: List<String>, val edits: List<Edit>,
        val writes: String?,
    )

    @Test fun everyCaseReadsAndWritesWhatSwiftReadsAndWrites() {
        val cases = examples(File(System.getProperty("docs.cases") ?: defaultCases()).readText())
        assertTrue("no cases were read", cases.isNotEmpty())
        val problems = mutableListOf<String>()
        for (example in cases) {
            val content = DocsContent.read(example.body)
            val actual = outline(content)
            if (actual != example.expected) {
                problems += "FAIL ${example.name}\n  want: ${example.expected.joinToString(" ⏎ ")}" +
                    "\n  got:  ${actual.joinToString(" ⏎ ")}"
            }
            val writes = example.writes ?: continue
            val blocks = content.blocks.toMutableList()
            for (edit in example.edits) change(blocks, edit)
            val html = DocsContent.stored(content.markdown, blocks)
            if (!content.editable || html != writes) {
                problems += "FAIL ${example.name} writes\n  want: ${writes.replace("\n", "⏎")}" +
                    "\n  got:  ${html.replace("\n", "⏎")}"
            }
        }
        assertEquals("", problems.joinToString("\n"))
    }

    @Test fun storedBodiesNeverTravelThroughADifferentSource() {
        assertTrue(DocsHTMLReader.isRichText("<h1>Title</h1>"))
        assertTrue(DocsHTMLReader.isRichText("\n<p>a</p>"))
        assertTrue(!DocsHTMLReader.isRichText("# Title"))
        assertTrue(DocsHTMLReader.isRichText("<img src=\"x\">"))
        assertTrue(DocsHTMLReader.isRichText("<hr><p>a</p>"))
        assertEquals(DocsContent.Source.Markdown, DocsContent.read("# Title\n\nWords").source)
        assertEquals(DocsContent.Source.Html, DocsContent.read("<p>Words</p>").source)
    }

    /** A Markdown body is edited as its text, so a save gives back exactly what was stored or typed. */
    @Test fun markdownBodiesAreSavedByteForByte() {
        val file = File(System.getProperty("docs.cases") ?: defaultCases()).resolveSibling("markdown.txt")
        val bodies = file.readText().split("\n====\n").drop(1)
        assertTrue("no Markdown bodies were read", bodies.isNotEmpty())
        for (body in bodies) {
            val content = DocsContent.read(body)
            assertEquals(body, DocsContent.Source.Markdown, content.source)
            assertTrue(body, content.editable)
            assertEquals(body, content.markdown)
            assertEquals(body, DocsContent.stored(content.markdown, content.blocks))
            assertTrue(body, DocsContent.heldAsSource(body, content.markdown))
            assertTrue(body, DocsContent.heldAsSource(body, null))
        }
        assertEquals(null, DocsContent.read("<p>a</p>").markdown)
        assertTrue(!DocsContent.heldAsSource("<p>a</p>", null))
    }

    @Test fun anAddressOpensTheFileOfItsOwnWireframe() {
        val base = "/knowledge-base/pages/p1"
        val file = "wfFile=content%2Fpages%2Fhome.yaml"
        assertEquals("content/pages/home.yaml", DocsPlace.packageFile("$base?wfPackage=p1&$file", "p1"))
        assertEquals(null, DocsPlace.packageFile("$base?wfPackage=p2&$file", "p1"))
        assertEquals(null, DocsPlace.packageFile("$base?wfPackage=p1&wfFile=", "p1"))
        assertEquals(null, DocsPlace.packageFile(base, "p1"))
    }

    @Test fun anOldVersionIsComparedAsSwiftComparesIt() {
        val comparisons = listOf(
            Triple("<p>one two three</p>", "<p>one two three</p>", emptyList()),
            Triple("<p>one two three</p>", "<p>one four three</p>", listOf("removed two", "added four")),
            Triple("<p>one two</p>", "<p>one <strong>two</strong></p>", listOf("formatting two")),
            Triple("<p>one</p>", "<p>one</p><p>two words</p>", listOf("added two words")),
            Triple("# T\n\nold text", "# T\n\nnew text", listOf("removed old", "added new")),
            Triple(
                "<p>due on Monday noon sharp</p>", "<p>sent by Friday sharp</p>",
                listOf("removed due on Monday noon", "added sent by Friday"),
            ),
            Triple("<p>a b</p><p>c</p>", "<p>c</p>", listOf("removed a b")),
        )
        for ((old, current, want) in comparisons) {
            val got = DocsVersionDiff.changes(DocsContent.read(old), DocsContent.read(current))
                .filter { it.kind != DocsChange.Kind.Same }
                .map { "${it.kind.name.lowercase()} ${it.text.trim()}" }
            assertEquals("$old -> $current", want, got)
        }
    }

    @Test fun aComparisonHoldsBothTextsWhole() {
        val texts = listOf(
            "Dear Ana,\nsee you  soon" to "Dear Tomas,\n\nsee you very soon!", "" to "a b", "a b" to "",
        )
        for ((old, current) in texts) {
            val changes = DocsVersionDiff.changes(old, current)
            assertEquals(old, changes.filter { it.kind != DocsChange.Kind.Added }.joinToString("") { it.text })
            assertEquals(current, changes.filter { it.kind != DocsChange.Kind.Removed }.joinToString("") { it.text })
        }
    }

    @Test fun everyAddressPointsWhereSwiftSaysItDoes() {
        val file = File(System.getProperty("docs.addresses") ?: File(defaultCases()).resolveSibling("addresses.txt").path)
        val lines = file.readLines().filter { !it.startsWith("#") && '\t' in it }
        assertTrue("no addresses were read", lines.isNotEmpty())
        val problems = lines.mapNotNull { line ->
            val (address, want) = line.split('\t', limit = 2)
            val got = outlined(DocsPlace.of(address))
            if (got == want.trim()) null else "FAIL address $address: want $want, got $got"
        }
        assertEquals("", problems.joinToString("\n"))
    }

    private fun outlined(owner: DocsOwner): String = when (owner) {
        is DocsOwner.Space -> "space ${owner.spaceId}"
        is DocsOwner.Project -> "project ${owner.id}"
        is DocsOwner.ProjectSpace -> "projectSpace ${owner.id} ${owner.spaceId}"
        is DocsOwner.Agent -> "agent ${owner.id}"
    }

    private fun outlined(place: DocsPlace?): String = when (place) {
        DocsPlace.Home -> "home"
        DocsPlace.Latest -> "latest"
        DocsPlace.SharedWithMe -> "shared"
        DocsPlace.Agents -> "agents"
        is DocsPlace.Browse -> "browse " + outlined(place.owner)
        is DocsPlace.Page -> listOfNotNull("page", place.pageId, place.owner?.let { outlined(it) }).joinToString(" ")
        is DocsPlace.View -> "view ${place.key}"
        null -> "none"
    }

    private fun defaultCases(): String {
        var folder: File? = File(System.getProperty("user.dir") ?: ".")
        while (folder != null) {
            val found = File(folder, "mobile/test/docs-native/cases.txt")
            if (found.isFile) return found.path
            folder = folder.parentFile
        }
        error("pass -Ddocs.cases=<path to cases.txt>")
    }

    private fun unescaped(line: String) = line.replace("\\n", "\n").replace("\\\\", "\\")

    /** `edit N words`, and `mark`, `link`, `type` or `page N from to words`. */
    private fun edit(text: String): Edit {
        if (text.startsWith("edit ")) {
            val parts = text.split(' ', limit = 3)
            return Edit(parts[0], parts[1].toInt(), 0, 0, unescaped(parts.getOrElse(2) { "" }))
        }
        val parts = text.split(' ', limit = 5)
        return Edit(parts[0], parts[1].toInt(), parts[2].toInt(), parts[3].toInt(), unescaped(parts[4]))
    }

    private fun change(blocks: MutableList<DocsBlock>, edit: Edit) {
        val (verb, line, from, to, words) = edit
        val path = blocks.docsLines.getOrNull(line)?.path ?: return
        if (verb == "edit") return blocks.docsType(path, words)
        blocks.docsRuns(path) { items ->
            when (verb) {
                "mark" -> items.docsToggle(DocsMark.entries.first { it.name.lowercase() == words }, from, to)
                "link" -> items.docsLink(from, to, words.ifEmpty { null })
                "type" -> items.docsReplace(from, to, words)
                else -> items.docsWikilink(from, to, words.substringAfter(' '), words.substringBefore(' '))
            }
        }
    }

    private fun examples(text: String): List<Example> {
        val result = mutableListOf<Example>()
        var name = ""
        val body = mutableListOf<String>()
        val expected = mutableListOf<String>()
        var writes: String? = null
        val edits = mutableListOf<Edit>()
        var inBody = false
        var inWrites = false
        for (raw in text.lineSequence()) {
            val line = raw.removeSuffix("\r")
            when {
                inBody -> if (line == ">>") inBody = false else body += line
                inWrites -> {
                    writes = unescaped(line)
                    inWrites = false
                }
                line == "<<" -> inBody = true
                line == "@@ writes" -> inWrites = true
                line.startsWith("@@ ") -> edits += edit(line.removePrefix("@@ "))
                line.startsWith("## ") -> {
                    if (name.isNotEmpty()) {
                        result += Example(name, body.joinToString("\n"), expected.toList(), edits.toList(), writes)
                    }
                    name = line.removePrefix("## ")
                    body.clear()
                    expected.clear()
                    writes = null
                    edits.clear()
                }
                else -> {
                    // Only the end is trimmed: the indentation says what sits inside what.
                    val kept = line.trimEnd()
                    if (name.isNotEmpty() && kept.isNotEmpty() && !kept.trimStart().startsWith("#")) expected += kept
                }
            }
        }
        if (name.isNotEmpty()) {
            result += Example(name, body.joinToString("\n"), expected.toList(), edits.toList(), writes)
        }
        return result
    }

    private fun quoted(value: String): String {
        val out = StringBuilder("\"")
        for (character in value) {
            when (character) {
                '\\' -> out.append("\\\\")
                '"' -> out.append("\\\"")
                '\n' -> out.append("\\n")
                '\t' -> out.append("\\t")
                '\u00A0' -> out.append("\\u00a0")
                else -> out.append(character)
            }
        }
        return out.append('"').toString()
    }

    private fun outlined(item: DocsInline): String {
        val symbols = mapOf(
            DocsMark.Bold to "*", DocsMark.Code to "`", DocsMark.Italic to "_", DocsMark.Strike to "~",
            DocsMark.Underline to "+",
        )
        val tags = DocsMark.nesting.filter { it in item.marks }.mapNotNull { symbols[it] }
        fun wrapped(value: String) = tags.joinToString("") + quoted(value) + tags.reversed().joinToString("")
        return when (item) {
            is DocsInline.Text -> wrapped(item.words)
            is DocsInline.Link -> "[" + wrapped(item.words) + "](" + quoted(item.href) + ")"
            is DocsInline.Wikilink -> "[[" + quoted(item.title) + " | " + quoted(item.pageID) + "]]"
            is DocsInline.Mention -> "@[" + quoted(item.id) + " | " + quoted(item.text) + "]"
            DocsInline.LineBreak -> "<br>"
        }
    }

    private fun pad(depth: Int) = "  ".repeat(depth)

    private fun outlined(block: DocsBlock, depth: Int): List<String> {
        fun line(items: List<DocsInline>) = items.joinToString(" ") { outlined(it) }
        return when (block) {
            is DocsBlock.Paragraph -> {
                val text = if (block.items.isEmpty()) "" else " " + line(block.items)
                listOf(pad(depth) + "p" + text)
            }
            is DocsBlock.Heading -> {
                val text = if (block.items.isEmpty()) "" else " " + line(block.items)
                listOf(pad(depth) + "h${block.level}" + text)
            }
            is DocsBlock.Quote -> listOf(pad(depth) + "quote") + block.blocks.flatMap { outlined(it, depth + 1) }
            is DocsBlock.ListBlock -> {
                var head = pad(depth) + "list " + if (block.ordered) "ol" else "ul"
                if (block.tasks) head += " tasks"
                if (block.start != 1) head += " start=${block.start}"
                val lines = mutableListOf(head)
                for (item in block.items) {
                    lines += pad(depth + 1) + "item" + when (item.checked) {
                        null -> ""
                        true -> " [x]"
                        else -> " [ ]"
                    }
                    lines += item.blocks.flatMap { outlined(it, depth + 2) }
                }
                lines
            }
            is DocsBlock.Code -> listOf(pad(depth) + "code " + quoted(block.language) + " " + quoted(block.text))
            is DocsBlock.Table -> listOf(pad(depth) + "table") + block.rows.flatMap { outlined(it, depth + 1) }
            is DocsBlock.Image ->
                listOf(pad(depth) + "img " + quoted(block.source) + " alt=" + quoted(block.alternate) +
                    " title=" + quoted(block.title))
            DocsBlock.Rule -> listOf(pad(depth) + "hr")
            is DocsBlock.Embed -> listOf(pad(depth) + "embed " + quoted(block.id))
            is DocsBlock.Unsupported ->
                listOf(pad(depth) + "unsupported " + quoted(block.kind) + " " + quoted(block.text))
        }
    }

    private fun outlined(row: List<DocsTableCell>, depth: Int): List<String> {
        val lines = mutableListOf(pad(depth) + "row")
        for (cell in row) {
            var head = pad(depth) + "  " + if (cell.header) "th" else "td"
            if (cell.colspan != 1) head += " colspan=${cell.colspan}"
            if (cell.rowspan != 1) head += " rowspan=${cell.rowspan}"
            if (cell.widths.isNotEmpty()) head += " widths=" + cell.widths.joinToString(",")
            val content = cell.blocks.joinToString("; ") { block ->
                outlined(block, 0).joinToString(" / ") { it.trim() }
            }
            lines += head + " [" + content + "]"
        }
        return lines
    }

    /** Notes keep to the words they were made on (`packages/schemas/src/kb-anchor.ts`). */
    @Test fun aNoteIsFoundWhereItsWordsAre() {
        val tail = "<p>See <a data-kb-page-id=\"p1\">Plan</a> on Monday<br>and sign</p>" +
            "<ul><li><p>on Monday</p></li></ul>"
        val noted = DocsPassages(DocsContent.read("<p>Ana signs on Monday.</p>$tail").blocks)
        val note = DocsAnchor("on Monday", "Ana signs on Monday.See Plan ", "and signon Monday", 29)
        fun place(anchor: DocsAnchor, passages: DocsPassages) = passages.find(anchor)?.let(passages::shown)
        assertEquals(note, noted.anchor(listOf(1), 9, 18))
        assertEquals("over a line break", "Monday", noted.anchor(listOf(1), 12, 22)?.quote)
        assertEquals("a blank", null, noted.anchor(listOf(1), 3, 4))
        assertEquals(mapOf(listOf(1) to (9 until 18)), place(note, noted))
        assertEquals(
            "the nearest", mapOf(listOf(2, 0, 0) to (0 until 9)),
            place(DocsAnchor("on Monday", startOffset = 46), noted),
        )
        assertEquals(mapOf(listOf(0) to (9 until 18)), place(note, DocsPassages(DocsContent.read(tail).blocks)))
        assertEquals("gone", null, place(note, DocsPassages(DocsContent.read("<p>on Tuesday</p>").blocks)))
        assertEquals(mapOf(listOf(1) to (12 until 22)), place(DocsAnchor("Mondayand"), noted))
    }

    private fun outline(content: DocsContent): List<String> {
        val source = if (content.source == DocsContent.Source.Html) "html" else "markdown"
        val state = if (content.editable) "editable" else "lossy"
        return listOf("$source $state") + content.blocks.flatMap { outlined(it, 0) }
    }
}
