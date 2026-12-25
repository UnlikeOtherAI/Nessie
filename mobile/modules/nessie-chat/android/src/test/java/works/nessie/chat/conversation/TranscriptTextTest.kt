package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class TranscriptTextTest {
    @Test fun nestedQuotesPreserveCodeListsLinksAndTableAlignment() {
        val source = "> > [Proof](/channels/one)\n> - Review\n>   - [ ] Print\n> ~~~\n> > raw\n> ~~~\n" +
            "| Format | Paper | Total |\n| :--- | :---: | ---: |\n| A4 | Silk | 3 |"
        val parts = transcriptParts(source)
        val quote = parts.first().children
        assertEquals("/channels/one", quote.first().children.single().runs.single().target)
        assertEquals(1, quote[2].indent)
        assertEquals(false, quote[2].checked)
        assertTrue(quote.last().code)
        assertEquals("> raw", quote.last().text)
        assertEquals(listOf(TranscriptColumn.Start, TranscriptColumn.Center, TranscriptColumn.End), parts.last().columns)
    }

    @Test fun distinguishesTasksQuotesAndTabularDataFromCode() {
        val parts = transcriptParts("- [x] Ready\n- [ ] Print\n> Proof\n| Size | Count |\n| --- | ---: |\n| A4 | 3 |\n~~~\n- [x] raw\n~~~")
        assertEquals(listOf(true, false), parts.take(2).map { it.checked })
        assertTrue(parts[2].quote)
        assertEquals(listOf("A4", "3"), parts[3].table.last())
        assertTrue(parts.last().code)
        assertNull(parts.last().checked)
    }

    @Test fun longerFenceKeepsShorterFenceAndUntrustedLinksInert() {
        val parts = transcriptParts("# Proof\n````kt\n```\n[hidden](/staff)\n````\n**Continue**")
        assertEquals(3, parts.size)
        assertTrue(parts.first().heading)
        assertTrue(parts[1].code)
        assertEquals("```\n[hidden](/staff)", parts[1].text)
        assertTrue(parts[1].runs.isEmpty())
        assertTrue(parts.last().strong)
    }

    @Test fun normalizesLooseFencesAsTheWebDoes() {
        // The cases of admin/test/message-markdown.test.ts, through the web's own normalisation.
        fun lines(text: String) = normalizeTranscriptFences(text.lines()).joinToString("\n")
        assertEquals("hey \n\n```\nis it done\nbi?\n```\n\n?", lines("hey ```is it done\nbi?```?"))
        assertEquals("\n```\nis it doneoi?\n```\n", lines("```is it doneoi?"))
        assertEquals("hey \n\n```\nis it done\nbi?\n```\n", lines("hey ```is it done\nbi?"))
        assertEquals("```ts\nconst answer = 42", lines("```ts\nconst answer = 42"))
        assertEquals("```ts\nconst answer = 42\n```", lines("```ts\nconst answer = 42\n```"))
    }

    @Test fun looseFencesKeepTheWordsOfTheirOwnAndNeighbouringLines() {
        val pair = transcriptParts("hey ```is it done\nbi?```?")
        assertEquals(listOf("hey ", "is it done\nbi?", "?"), pair.map { it.text })
        assertEquals(listOf(false, true, false), pair.map { it.code })
        assertEquals("is it doneoi?", transcriptParts("```is it doneoi?").single().text)
        val command = transcriptParts("```ls -la\nmore text").single()
        assertTrue(command.code)
        assertEquals("", command.language)
        assertEquals("ls -la\nmore text", command.text)
        val closing = transcriptParts("before\n```\nls -la\n``` after")
        assertEquals(listOf("before", "ls -la", " after"), closing.map { it.text })
        assertEquals(listOf(false, true, false), closing.map { it.code })
    }

    @Test fun fencesAQuoteOrALongerFenceHoldsStayAsTheParserAlreadyReadsThem() {
        val quoted = transcriptParts("> ```js\n> code\n> ```").single()
        assertTrue(quoted.quote)
        assertEquals(listOf("js" to "code"), quoted.children.map { it.language to it.text })
        val nested = transcriptParts("````md\n```js\nx\n```\n````").single()
        assertEquals("md" to "```js\nx\n```", nested.language to nested.text)
        val loose = transcriptParts("> ```is it done\n> more").single().children.single()
        assertEquals("" to "is it done\nmore", loose.language to loose.text)
    }

    @Test fun aFenceClosedOnItsOwnLineIsABlockAndALanguageHoldsNoBacktick() {
        val pair = transcriptParts("```ls -la```\nmore text")
        assertEquals(listOf("ls -la", "more text"), pair.map { it.text })
        assertEquals(listOf(true, false), pair.map { it.code })
        // CommonMark reads the rest of the line as the language, and a backtick ends that reading.
        assertFalse(transcriptParts("```a`b\nmore text").single().code)
    }

    @Test fun streamingAndInlineCodeNeverCreateNavigation() {
        val parts = transcriptParts("`https://example.invalid`\n~~~\nhttps://example.invalid\n")
        assertTrue(parts.last().code)
        assertTrue(parts.flatMap { it.runs }.none { it.target != null })
    }

    @Test fun displayTargetsStaySeparateFromUntrustedLabels() {
        val item = transcriptParts("[Proof](/channels/one) and [site](https://example.invalid) [x](//invalid) [no](data:text/html)").single()
        assertEquals(listOf("/channels/one", "https://example.invalid"), item.runs.mapNotNull { it.target })
        assertEquals(listOf("Proof", "site"), item.runs.filter { it.target != null }.map { it.text })
        assertTrue(item.text.contains("[x](//invalid)"))
        assertTrue(item.text.contains("[no](data:text/html)"))
    }

    @Test fun preservesRepeatedInlineLabelsAndTheirLocations() {
        val runs = transcriptRuns("قبل [فتح](/channels/one) ثم [فتح](/channels/two).")
        assertEquals(listOf("قبل ", "فتح", " ثم ", "فتح", "."), runs.map { it.text })
        assertEquals(listOf(null, "/channels/one", null, "/channels/two", null), runs.map { it.target })
    }

    @Test fun stylesInlineTextAndKeepsCodeLiteral() {
        val runs = transcriptRuns("A **bold** and _italic_ with ~~old~~, then `[code](/channels/one)`.")
        assertEquals("bold", runs.single { it.bold }.text)
        assertEquals("italic", runs.single { it.italic }.text)
        assertEquals("old", runs.single { it.strike }.text)
        assertEquals("[code](/channels/one)", runs.single { it.code }.text)
        assertTrue(runs.none { it.target != null })
    }

    @Test fun preservesInlineDestinationsInListItemsAndTableCells() {
        val parts = transcriptParts("4. [First](/channels/one)\n| [Header](/channels/two) | Value |\n| --- | --- |")
        assertEquals("4.", parts.first().marker)
        assertEquals("/channels/one", parts.first().runs.single().target)
        assertEquals("/channels/two", transcriptRuns(parts.last().table.first().first()).single().target)
    }
}
