package works.nessie.ui

import androidx.compose.ui.text.TextRange
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RichMarkdownTest {
    @Test
    fun formatsOnlyTheSelectedOccurrence() {
        val source = RichMarkdown("teď teď")
        val formatted = checkNotNull(source.apply(NessieRichTextCommand.Bold, TextRange(4, 7)))
        assertEquals("teď **teď**", formatted.source)
        val model = RichMarkdown(formatted.source)
        assertEquals("teď teď", model.text)
        assertEquals("teď teď", model.apply(NessieRichTextCommand.Bold, TextRange(4, 7))?.source)
    }

    @Test
    fun editsAndRemovesLinkAtSelectionWithoutTouchingMedia() {
        val media = "![Logo](https://example.com/logo.png)"
        val model = RichMarkdown("Hi {{first_name}}\n[🙂](https://example.com/old)\n$media")
        val selection = TextRange(18, 20)
        assertEquals("https://example.com/old", model.linkDestination(selection))
        assertEquals("Hi {{first_name}}\n[🙂](<https://example.com/new(one)>)\n$media",
            model.apply(NessieRichTextCommand.Link, selection, "https://example.com/new(one)")?.source)
        assertEquals("Hi {{first_name}}\n🙂\n$media", model.apply(NessieRichTextCommand.Link, selection)?.source)
        assertFalse(isRichTextLink("https://user@example.com"))
        assertFalse(isRichTextLink("javascript:alert(1)"))
        assertTrue(isRichTextLink("mailto:ana@example.com"))
    }

    @Test
    fun literalEditsPreserveWrappersAndKeepCodeVerbatim() {
        val model = RichMarkdown("**abc** *def*")
        assertEquals("**a**!*f*", model.literalEdit(TextRange(1, 6), "!", null).source)
        assertEquals("**a**__!__*f*", model.literalEdit(TextRange(1, 6), "!", "**").source)
        val bold = RichMarkdown("teď **teď** _a_")
        assertEquals("teď **🙂** _a_", bold.literalEdit(TextRange(4, 7), "🙂", "**").source)
        val code = RichMarkdown("`ab`")
        assertEquals("``a`b``", code.literalEdit(TextRange(1), "`", null).source)
        val change = richTextChange("🙂🙂", "🙂", TextRange(0, 2))
        assertEquals(TextRange(0, 2) to "", change)
    }

    /** Types character by character, as a person does. */
    private fun typed(text: String, into: String = "", at: Int? = null): String {
        var model = RichMarkdown(into)
        var place = at ?: model.text.length
        for (char in text) {
            val edit = model.literalEdit(TextRange(place), char.toString(), null)
            model = RichMarkdown(edit.source)
            place = model.displayOffset(edit.selection.end)
        }
        return model.source
    }

    @Test
    fun ordinaryPunctuationIsStoredAsTyped() {
        for (text in listOf(
            "Hello. Nice e-mail!", "first_name+tag@example.com", "3.50 (net) | 5 > 4 #tag", "[sic] a~b",
            "https://example.com/_a_/b-c.html?x=1&y=2#top",
        )) assertEquals(text, typed(text))
    }

    @Test
    fun formattingCharactersReadAsTyped() {
        val cases = mapOf(
            "- item" to "\\- item", "1. item" to "1\\. item", "-5" to "-5", "3.5" to "3.5", "# a" to "\\# a",
            "> a" to "\\> a", "*a*" to "\\*a\\*", "_a_" to "\\_a_", "~~a~~" to "~\\~a~\\~",
            "[a](b)" to "[a]\\(b)", "&amp;" to "&amp\\;", "---" to "\\---", "a\n- b" to "a\n\\- b",
        )
        for ((text, source) in cases) {
            assertEquals(source, typed(text))
            assertEquals(text, RichMarkdown(source).text)
            assertEquals(text, nessiePlainText(source))
        }
    }

    @Test
    fun anEditThatMakesAListEscapesItAndARealListStays() {
        assertEquals("\\- a", typed(" ", "-a", 1))
        assertEquals("- ab", typed("b", "- a"))
        assertEquals("\n- a", typed("\n", "- a", 0))
        assertEquals("x\\- a", typed("x", "\\- a", 0))
        val item = RichMarkdown("- item")
        assertEquals("- x", item.literalEdit(TextRange(2, 6), "x", null).source)
    }

    @Test
    fun wordsAfterFormattingJoinItAndSpacesStandOutside() {
        assertEquals("**abc** d", typed("c", "**ab** d", 2))
        assertEquals("[ab](https://example.com)c", typed("c", "[ab](https://example.com)"))
        val model = RichMarkdown("**ab**")
        val space = model.literalEdit(TextRange(2), " ", null)
        assertEquals("**ab** " to "**", space.source to space.continues)
        assertEquals("**ab**c", model.literalEdit(TextRange(2), "c", "**").source)
    }

    @Test
    fun commandsWorkOnTheSelectedWords() {
        fun applied(command: NessieRichTextCommand, source: String, from: Int, to: Int) =
            RichMarkdown(source).apply(command, TextRange(from, to))?.source
        val bold = NessieRichTextCommand.Bold
        assertEquals("one **two**", applied(bold, "one two", 4, 7))
        assertEquals("**a**b**c**", applied(bold, "**abc**", 1, 2))
        assertEquals("**a b**", applied(bold, "**a** b", 0, 3))
        assertEquals("**ab**", applied(bold, "**a**b", 1, 2))
        assertEquals("## **a**", applied(bold, "## a", 0, 1))
        assertEquals("**_ab_**", applied(NessieRichTextCommand.Italic, "**ab**", 0, 2))
        assertEquals("**a**\n**b**", applied(bold, "a\nb", 0, 3))
        assertEquals("`a*b`", applied(NessieRichTextCommand.InlineCode, "a\\*b", 0, 3))
        assertEquals(null, applied(bold, "ab", 1, 1))
        assertEquals(setOf(bold), RichMarkdown("a **b**").active(TextRange(2, 3)))
        assertEquals(emptySet<NessieRichTextCommand>(), RichMarkdown("a **b** c").active(TextRange(2)))
        assertEquals(setOf(bold), RichMarkdown("a **b** c").active(TextRange(3)))
    }

    @Test
    fun plainTextKeepsWordsAddressesAndPictures() {
        val picture = "![Logo](https://example.com/logo.png)"
        assertEquals("Plan\nHi us (https://example.com)\n- a\n$picture",
            nessiePlainText("## Plan\n**Hi** [us](https://example.com)\n- a\n$picture"))
        val words = "- 5 * 3 $picture\n1. [x](y)"
        assertEquals("\\- 5 \\* 3 $picture\n1\\. [x\\]\\(y)", nessieMarkdown(words))
        assertEquals(words, nessiePlainText(nessieMarkdown(words)))
    }
}
