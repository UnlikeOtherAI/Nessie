package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class FinanceBookPathTest {
    private val id = "902e1ab8-8846-407e-88b6-548dfc982a82"

    @Test fun namesTheBusinessOnEveryRequestForItsBooks() {
        assertEquals("cash?entityId=$id", financeBookPath("cash", id))
        assertEquals("$FINANCE_API/cash?area=accounts&entityId=$id",
            financeBookPath("$FINANCE_API/cash?area=accounts", id))
        assertEquals("general-ledger/history?entityId=a%26b%3Dc", financeBookPath("general-ledger/history", "a&b=c"))
        // The server refuses an empty name instead of showing another business.
        assertEquals("bank-connections?entityId=", financeBookPath("bank-connections", ""))
    }

    @Test fun leavesEveryOtherRequestAlone() {
        assertEquals("cash", financeBookPath("cash", null))
        assertEquals("cash?entityId=$id", financeBookPath("cash?entityId=$id", "other"))
        for (path in listOf("entities", "me/receipts", "payroll", "native/context", "cashier"))
            assertEquals(path, financeBookPath(path, id))
    }

    @Test fun knowsWhichPagesShowOneBusiness() {
        for (path in listOf("/finance/live/cash/accounts", "/finance/live/month-end", "/finance/live/general-ledger/close"))
            assertTrue(path, financeBookPage(path, null))
        assertTrue(financeBookPage("/admin/finance", null))
        assertTrue(financeBookPage("/admin/finance", "labels"))
        assertFalse(financeBookPage("/admin/finance", "entities"))
        assertFalse(financeBookPage("/finance/live", null))
        assertFalse(financeBookPage("/finance/live/me", null))
    }
}
