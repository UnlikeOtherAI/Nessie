package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class TranscriptTextTest {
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
        assertTrue(parts[1].links.isEmpty())
        assertTrue(parts.last().strong)
    }

    @Test fun streamingAndInlineCodeNeverCreateNavigation() {
        val parts = transcriptParts("`https://example.invalid`\n~~~\nhttps://example.invalid\n")
        assertTrue(parts.last().code)
        assertTrue(parts.all { it.links.isEmpty() })
    }

    @Test fun displayTargetsStaySeparateFromUntrustedLabels() {
        val item = transcriptParts("[Proof](/channels/one) and [site](https://example.invalid) [x](//invalid) [no](data:text/html)").single()
        assertEquals(listOf("/channels/one", "https://example.invalid"), item.links)
        assertEquals(listOf("Proof", "site"), item.linkLabels)
        assertTrue(item.text.contains("[x](//invalid)"))
        assertTrue(item.text.contains("[no](data:text/html)"))
    }
}
