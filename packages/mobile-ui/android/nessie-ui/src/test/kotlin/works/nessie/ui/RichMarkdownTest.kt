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
        assertEquals("**a**\\!*f*", model.literalEdit(TextRange(1, 6), "!", null).source)
        val code = RichMarkdown("`ab`")
        assertEquals("``a`b``", code.literalEdit(TextRange(1), "`", null).source)
        val change = richTextChange("🙂🙂", "🙂", TextRange(0, 2))
        assertEquals(TextRange(0, 2) to "", change)
    }
}
