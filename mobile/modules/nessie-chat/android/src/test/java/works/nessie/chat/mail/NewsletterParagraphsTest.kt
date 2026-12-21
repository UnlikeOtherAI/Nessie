package works.nessie.chat

import androidx.compose.ui.text.style.TextAlign
import org.junit.Assert.*
import org.junit.Test
import works.nessie.ui.NessieParagraph
import works.nessie.ui.NessieRichRun

class NewsletterParagraphsTest {
    @Test fun formattedBlocksKeepOnlySupportedMarkup() {
        val original = """<p style="text-align:center"><u><b>Month</b></u> in <s>brief</s></p>""" +
            """<blockquote>Notes</blockquote><ol><li>First</li><li><em>Second</em></li></ol><p><br></p>""" +
            """<a href="https://example.org/?a=1&amp;b=2">Read</a><script>secret</script>"""
        val lines = newsletterLines(emailBlocks(original, true, true) { it.replace("&amp;", "&") })
        assertEquals(TextAlign.Center, lines.first().alignment)
        val encoded = newsletterHtml(lines)
        assertTrue(encoded.contains("""<p style="text-align:center"><u><strong>Month</strong></u>"""))
        assertTrue(encoded.contains("<blockquote>Notes</blockquote><ol><li>First</li><li><em>Second</em></li></ol>"))
        assertTrue(encoded.contains("""<p><br></p><p><a href="https://example.org/?a=1&amp;b=2">Read</a></p>"""))
        assertFalse(encoded.contains("secret"))
    }

    @Test fun pastedMarkupIsLiteralAndUnsafeLinksAreStripped() {
        val line = NessieParagraph(listOf(NessieRichRun("<b>&", target = "javascript:alert(1)")))
        assertEquals("<p>&lt;b&gt;&amp;</p>", newsletterHtml(listOf(line)))
    }

}
