package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class FinanceReceiptScanTest {
    @Test
    fun scansRespectTheEnteredCurrencyAndKeepManualFields() {
        val scan = JSONObject().put("supplier", "Station").put("vatAmount", "4.00")
            .put("money", JSONObject().put("currency", "EUR").put("amount", "24.00"))
        val draft = ReceiptDraft.initial(null, null)
        assertEquals("EUR", draft.fill(scan)["currency"])
        val manuallySelected = draft.edit("currency", "GBP").fill(scan)
        assertEquals("GBP", manuallySelected["currency"])
        assertEquals("", manuallySelected["amount"])
        assertEquals("", manuallySelected["vatAmount"])
        assertEquals("Station", manuallySelected["merchant"])
        val same = draft.edit("currency", "EUR").edit("merchant", "Kiosk").fill(scan)
        assertEquals("Kiosk", same["merchant"])
        assertEquals("24.00", same["amount"])
        assertEquals("4.00", same["vatAmount"])
    }
}
