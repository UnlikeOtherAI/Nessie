package works.nessie.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DocsSpreadsheetUploadTest {
    /** The names the web's upload queue sends to the spreadsheet import. */
    @Test fun anUploadedSheetFileBecomesASpreadsheetAndEveryOtherFileStaysAFile() {
        listOf("budget.xlsx", "Ledger.CSV", "export.2026.tsv").forEach {
            assertTrue(it, DocsFileKind.makesSpreadsheet(it))
        }
        listOf("old.xls", "notes.md", "report.pdf", "xlsx", "budget.xlsx.zip").forEach {
            assertFalse(it, DocsFileKind.makesSpreadsheet(it))
        }
    }
}
