package works.nessie.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DocsWorkbookProgressTest {
    @Test fun onlyTheLinkedWorksheetOffersRefreshAndUnlinkEvenWhenTheTargetIsUnavailable() {
        assertTrue(docsWorkbookHasProgress("ready"))
        assertTrue(docsWorkbookHasProgress("unavailable"))
        assertFalse(docsWorkbookHasProgress("none"))
        assertFalse(docsWorkbookHasProgress(""))
    }
}
