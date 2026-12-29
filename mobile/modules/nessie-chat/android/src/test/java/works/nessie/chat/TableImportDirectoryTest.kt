package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class TableImportDirectoryTest {
    private val spaces = listOf(TableImportDocument("a", "Sales"), TableImportDocument("b", "Events"))
    private val file = TableImportDocument("list", "Venues.csv")

    @Test fun retryReadsOnlyTheFailedListAndLateResultsStayOut() {
        val directory = TableImportDirectory()
        fun read(id: String?) = requireNotNull(directory.begin(id))
        val first = read(null)
        assertNull(directory.begin(null))
        directory.finish(first, failure = "offline")
        assertEquals("offline", directory.failure)
        assertNull(directory.spaceId)
        directory.finish(read(null), spaces)
        assertNull(directory.failure)
        assertEquals(spaces, directory.spaces)
        assertNull(directory.begin("removed"))

        val earlier = read("a")
        val other = read("b")
        val latest = read("a")
        assertNull(directory.begin("a"))
        directory.finish(earlier, listOf(file))
        assertTrue(directory.documents.isEmpty())
        assertSame(latest, directory.pending)
        directory.finish(latest, failure = "retry")
        assertEquals("a", directory.spaceId)
        assertEquals("retry", directory.failure)
        directory.finish(read("a"), listOf(file))
        directory.finish(other, failure = "late")
        assertNull(directory.failure)
        assertEquals(listOf(file), directory.documents)
        val dismissed = read("b")
        assertTrue(directory.documents.isEmpty())
        val next = TableImportDirectory()
        val reopened = requireNotNull(next.begin(null))
        next.finish(dismissed, failure = "late")
        assertSame(reopened, next.pending)
        assertNull(next.failure)
        next.finish(reopened)
        assertNull(next.pending)
        assertTrue(next.spaces.isEmpty())
    }

    @Test fun onlySpreadsheetsAndSupportedFilesCanBePicked() {
        assertTrue(TableImportDocument.accepts("spreadsheet", "Sales"))
        for (name in listOf("A.CSV", "B.tsv", "C.xlsx")) {
            assertTrue(TableImportDocument.accepts("file", name))
            assertFalse(TableImportDocument.accepts("folder", name))
            assertFalse(TableImportDocument.accepts("document", name))
        }
        assertFalse(TableImportDocument.accepts("file", "A.pdf"))
    }
}
