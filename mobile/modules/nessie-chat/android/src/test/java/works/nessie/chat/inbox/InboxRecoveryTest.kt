package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class InboxRecoveryTest {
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
