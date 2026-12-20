package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class InboxRecoveryTest {
    @Test fun smsEstimatesRespectExtensionAndSurrogatePairs() {
        assertEquals(0 to "GSM-7", smsSegments(""))
        assertEquals(1 to "GSM-7", smsSegments("^".repeat(80)))
        assertEquals(2 to "GSM-7", smsSegments("£".repeat(159) + "€"))
        assertEquals(3 to "GSM-7", smsSegments("a".repeat(307)))
        assertEquals(1 to "UCS-2", smsSegments("📐".repeat(35)))
        assertEquals(2 to "UCS-2", smsSegments("📐".repeat(35) + "a"))
    }

    @Test fun onlyExplicitCreditFailuresAllowAnSmsRetry() {
        assertEquals(false, smsRefusal("BILLING_SMS_INSUFFICIENT_CREDITS"))
        assertEquals(true, smsRefusal("PREPAID_UNAVAILABLE"))
        assertNull(smsRefusal("DELIVERY_UNKNOWN"))
    }

    @Test fun uncertainResultsCannotDiscardAReceipt() {
        for (code in listOf("NETWORK", "HTTP_408", "HTTP_429", "HTTP_503"))
            assertFalse(PageFailure(code).definiteDeliveryFailure())
        assertTrue(PageFailure("HTTP_422").definiteDeliveryFailure())
    }

    @Test fun templatesExpandOnlyTheSelectedContactsName() {
        val source = "{{first_name}}: {{ name }} ({{order_id}})"
        val resolved = fillReplyNames(source, "Eliška Nová")
        assertEquals("Eliška: Eliška Nová ({{order_id}})", resolved)
        assertEquals(setOf("order_id"), replyFields(resolved))
        assertEquals(source, fillReplyNames(source, ""))
    }
}
