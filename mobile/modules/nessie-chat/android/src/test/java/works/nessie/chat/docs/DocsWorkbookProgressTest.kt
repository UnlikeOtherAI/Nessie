package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DocsWorkbookProgressTest {
    @Test fun aStaleFileRequiresReopeningAndUnlinkDoesNotDependOnSpreadsheetHeaders() {
        assertEquals(DocsWorkbookProgressFailure.Changed, DocsWorkbookProgressFailure.from("HTTP_409", false))
        assertEquals(DocsWorkbookProgressFailure.Changed, DocsWorkbookProgressFailure.from("HTTP_409", true))
        assertEquals(DocsWorkbookProgressFailure.Unlink, DocsWorkbookProgressFailure.from("HTTP_503", true))
        assertEquals(DocsWorkbookProgressFailure.Link, DocsWorkbookProgressFailure.from("HTTP_400", false))
    }

    @Test fun aTemporaryFailureRetriesTheSameSheetAndRange() {
        val current = DocsWorkbookRange("first", 26)
        assertEquals(current, current.retry("HTTP_503"))
        assertEquals(current, current.retry(null))
        assertEquals(DocsWorkbookRange(), current.retry("HTTP_400"))
        assertEquals(DocsWorkbookRange(), current.retry("HTTP_413"))
    }

    @Test fun jumpKeepsTheSheetAndRemainsAvailableOnAnEmptyPage() {
        val current = DocsWorkbookRange("first", 26)
        assertEquals(current, current.jump(50, 75))
        assertEquals(DocsWorkbookRange("first", 51), current.jump(51, 75))
        assertNull(current.jump(76, 75))
        assertNull(current.jump(0, 0))
        assertFalse(current.isEmpty(0, false))
        assertFalse(DocsWorkbookRange().isEmpty(0, true))
        assertTrue(DocsWorkbookRange().isEmpty(0, false))
    }

    @Test fun onlyTheLinkedWorksheetOffersRefreshAndUnlinkEvenWhenTheTargetIsUnavailable() {
        assertTrue(docsWorkbookHasProgress("ready"))
        assertTrue(docsWorkbookHasProgress("unavailable"))
        assertFalse(docsWorkbookHasProgress("none"))
        assertFalse(docsWorkbookHasProgress(""))
    }
}
