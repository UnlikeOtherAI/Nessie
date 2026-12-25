package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class EmailMarkupTest {
    private fun parse(html: String, links: Boolean = true) = emailBlocks(html, links, links) {
        it.replace("&amp;", "&")
    }

    @Test fun onlyVisibleContentIsReadAndLinksDoNotFlattenFormatting() {
        val document = parse("""
            <head><style>masked</style></head><h2>Proof</h2>
            <p><span style="display: none">masked</span><a href="https://example.org/?a=1&amp;b=2">Read <b>this</b></a></p>
            <div aria-hidden="true"><i>masked</i></div><script>masked</script>
            <ol><li>First</li><li>Second</li></ol>
        """.trimIndent())
        assertEquals(listOf("Proof", "Read this", "1. First", "2. Second"),
            document.map { block -> block.runs.joinToString("") { it.text } })
        assertTrue(document.first().heading)
        assertTrue(document[1].runs.last().bold)
        assertTrue(document[1].runs.all { it.target == "https://example.org/?a=1&b=2" })
    }

    @Test fun requestedWidthAppliesToEachOccurrenceAndOnlyAcceptsPositiveFiniteNumbers() {
        val markup = listOf("48", "96.5", "0", "-8", "NaN", "Infinity", "60%").joinToString("") {
            """<img width="$it" src="https://example.org/logo.png">"""
        }
        assertEquals(listOf(48f, 96.5f, null, null, null, null, null), parse(markup, false).map { it.imageWidth })
    }

    @Test fun textAndArtworkCanBeReadWithoutActivatingRemoteContent() {
        val source = """<a href="mailto:alex@example.invalid"><img data-blocked-src="//example.org/a.png" alt="A &amp; B"></a>"""
        val artwork = parse(source).single()
        assertEquals("A & B", artwork.runs.single().text)
        assertEquals("https://example.org/a.png", artwork.image)
        assertEquals("mailto:alex@example.invalid", artwork.runs.single().target)
        assertNull(parse(source, false).single().runs.single().target)
        assertNull(parse("""<img src="file:///secret" alt="label">""").single().image)
    }

    @Test fun mailLinkTargetsAllowDialingWithoutAcceptingCommands() {
        assertEquals("+44 7700 900123", mailDialNumber("tel:+44 7700 900123"))
        for (url in listOf("tel:*123#", "tel:000;123", "tel:1%23", "intent://app", "https://user@host",
            "javascript:alert(1)", "mailto:other@example.org")) assertNull(mailReadingTarget(url, false))
    }

    @Test fun channelHistoryIsNewestFirstWithoutDuplicatesOrEmptyEntries() {
        val seen = (1..10).map(Int::toString)
        assertEquals(listOf("5", "1", "2", "3", "4", "6", "7", "8"),
            recentChannelIds("5", listOf("", "1") + seen))
    }
}
