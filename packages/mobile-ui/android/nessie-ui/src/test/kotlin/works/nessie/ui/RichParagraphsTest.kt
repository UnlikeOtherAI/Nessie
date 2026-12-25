package works.nessie.ui

import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.style.TextAlign
import org.junit.Assert.*
import org.junit.Test
import works.nessie.ui.NessieRichTextCommand as Tool

class RichParagraphsTest {
    private var saved = emptyList<NessieParagraph>()
    private val format = NessieParagraphFormat(
        { listOf(NessieParagraph(listOf(NessieRichRun(it)))) },
        { lines -> saved = lines; lines.toString() },
    )

    @Test fun exactSelectionAndExistingFormattingSurviveLinksAndAlignment() {
        val selected = TextRange(4, 7)
        var doc = format.read("teď teď")
        fun apply(tool: Tool, address: String = "") {
            doc = requireNotNull(doc.apply(tool, selected, address)).document
            assertTrue(doc.source.isNotEmpty())
        }
        apply(Tool.Bold)
        apply(Tool.Underline)
        apply(Tool.AlignRight)
        apply(Tool.Link, "https://example.org/")
        assertEquals(TextAlign.Right, saved.single().alignment)
        assertFalse(saved.single().runs.first().bold)
        assertTrue(saved.single().runs.last().underline)
        assertEquals("https://example.org/", doc.linkDestination(selected))
        apply(Tool.LinkRemove)
        assertEquals("", doc.linkDestination(selected))
        assertTrue(saved.single().runs.last().bold)
        assertNull(doc.apply(Tool.Link, selected, "javascript:alert(1)"))
    }

    @Test fun aProductCompletesTheAddressAPersonTyped() {
        val completing = NessieParagraphFormat(
            { listOf(NessieParagraph(listOf(NessieRichRun(it)))) }, { it.toString() },
            { typed -> if (':' in typed) typed else "https://$typed".takeIf { '.' in typed } },
        )
        val doc = completing.read("site")
        val all = TextRange(0, 4)
        assertTrue(doc.validLink("acme.com"))
        assertEquals("https://acme.com", doc.apply(Tool.Link, all, "acme.com")?.document?.linkDestination(all))
        assertFalse(doc.validLink("acme"))
        assertNull(doc.apply(Tool.Link, all, "javascript:alert(1)"))
        assertFalse(format.read("site").validLink("acme.com"))
    }

    @Test fun listChangeAndLiteralInsertionPreserveSurrogatePairs() {
        val doc = format.read("✉️\n🌍")
        val list = requireNotNull(doc.apply(Tool.NumberedList, TextRange(0, doc.text.length)))
        assertEquals("1. ✉️\n2. 🌍", list.document.text)
        val plain = requireNotNull(list.document.apply(Tool.NumberedList, list.selection))
        assertEquals(doc.text, plain.document.text)
        assertEquals("<b>**", plain.document.type(plain.selection, "<b>**", null).document.text)
    }
}
