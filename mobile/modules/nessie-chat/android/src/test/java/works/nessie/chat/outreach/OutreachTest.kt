package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class OutreachTest {
    @Test fun signatureDropsOnlyLinesWithEntirelyEmptyFields() {
        assertEquals("Studio\nAlex · \nme@example.invalid",
            resolveSignature("Studio\n{FULL_NAME} · {ROLE}\nTel: {PHONE}\n{EMAIL}",
                mapOf("FULL_NAME" to "Alex", "EMAIL" to "me@example.invalid")))
    }

    @Test fun videoPreviewRequiresAnOrdinaryWebUrl() {
        assertTrue(outreachMediaLink("https://example.org/watch?v=123"))
        for (value in listOf("file:///tmp/clip", "https://other@example.org/", "javascript:void(0)", "//example.org",
            "https://example.org/a b", "https://example.org/<a>")) assertFalse(value, outreachMediaLink(value))
    }
}
