package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CardExternalUrlTest {
    @Test
    fun acceptsOnlyHttpOriginsWithoutCredentials() {
        val valid = "https://example.org/results?q=nessie"
        assertEquals(valid, cardExternalUrl(valid))
        assertNull(cardExternalUrl("https://person:password@example.org/"))
        assertNull(cardExternalUrl("//example.org/"))
        assertNull(cardExternalUrl("javascript:alert(1)"))
        assertNull(cardExternalUrl("https:///missing-host"))
        assertNull(cardExternalUrl("https://example.org/line\nbreak"))
    }
}
