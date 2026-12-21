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

    @Test fun listChangeAndLiteralInsertionPreserveSurrogatePairs() {
        val doc = format.read("✉️\n🌍")
        val list = requireNotNull(doc.apply(Tool.NumberedList, TextRange(0, doc.text.length)))
        assertEquals("1. ✉️\n2. 🌍", list.document.text)
        val plain = requireNotNull(list.document.apply(Tool.NumberedList, list.selection))
        assertEquals(doc.text, plain.document.text)
        assertEquals("<b>**", plain.document.type(plain.selection, "<b>**", null).document.text)
    }
}
