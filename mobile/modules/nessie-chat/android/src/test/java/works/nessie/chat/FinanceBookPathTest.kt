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
        // These take no business, and several refuse a request that names one.
        for (path in listOf("entities", "me/receipts", "native/context", "cashier", "access/payroll", "payroll/time",
            "payroll/imports/people", "payroll/runs/1/people/2/calculation/apply", "payroll/detail-requests",
            "payroll/people/1/country-facts"))
            assertEquals(path, financeBookPath(path, id))
    }

    @Test fun namesTheBusinessOnPayroll() {
        for (path in listOf("payroll", "payroll/access", "payroll/setup", "payroll/commands", "payroll/periods/1",
            "payroll/months/2026-11/working-papers", "$FINANCE_API/payroll/payslips/1/download"))
            assertEquals("$path?entityId=$id", financeBookPath(path, id))
    }

    @Test fun worksOnTheLinkedThenTheChosenThenTheDefaultBusiness() {
        assertEquals("linked", currentFinanceBusiness("linked", "chosen", "usual"))
        assertEquals("chosen", currentFinanceBusiness(null, "chosen", "usual"))
        // A remembered business that is gone is forgotten, which leaves the default.
        assertEquals("usual", currentFinanceBusiness(null, null, "usual"))
        assertEquals(null, currentFinanceBusiness(null, null, ""))
    }

    @Test fun namesTheBusinessInTheAddressOfOneRecord() {
        assertEquals("/finance/live/cash/accounts/$id?entityId=b",
            financeRecordAddress("/finance/live/cash/accounts/$id", "b"))
        assertEquals("/finance/live/cash/receipts?tab=review&submission=$id&entityId=b",
            financeRecordAddress("/finance/live/cash/receipts?tab=review&submission=$id", "b"))
        assertEquals("/admin/finance?section=employers&employer=$id&entityId=b",
            financeRecordAddress("/admin/finance?section=employers&employer=$id", "b"))
        for (address in listOf("/finance/live/cash/accounts", "/finance/live/clients/$id",
            "/finance/live/me/receipts/$id", "/finance/live/cash/accounts/$id?entityId=a",
            "/admin/finance?bankReturn=$id", "/channels/$id"))
            assertEquals(address, financeRecordAddress(address, "b"))
        // A team with one business keeps its addresses as they are.
        assertEquals("/finance/live/cash/accounts/$id",
            financeRecordAddress("/finance/live/cash/accounts/$id", null))
    }

    @Test fun knowsWhichPagesShowOneBusiness() {
        for (path in listOf("/finance/live/cash/accounts", "/finance/live/month-end", "/finance/live/general-ledger/close"))
            assertTrue(path, financeBookPage(path, null))
        assertTrue(financeBookPage("/admin/finance", null))
        assertTrue(financeBookPage("/admin/finance", "labels"))
        assertFalse(financeBookPage("/admin/finance", "entities"))
        assertFalse(financeBookPage("/finance/live", null))
        assertFalse(financeBookPage("/finance/live/me", null))
        for (path in listOf("/finance/live/payroll", "/finance/live/payroll/runs/$id"))
            assertTrue(path, financeBookPage(path, null))
        assertTrue(financeBookPage("/admin/finance", "payroll"))
        for (path in listOf("/finance/live/payroll/time", "/finance/live/payroll/people/import",
            "/finance/live/payroll/runs/$id/import"))
            assertFalse(path, financeBookPage(path, null))
    }
}
