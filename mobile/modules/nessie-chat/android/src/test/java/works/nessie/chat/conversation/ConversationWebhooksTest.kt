package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class ConversationWebhooksTest {
    @Test fun testCommandKeepsTheEntireAddressInOneShellArgument() {
        val url = "https://example.test/hooks/it's?a=1&b=2"
        assertEquals(
            """curl -X POST 'https://example.test/hooks/it'"'"'s?a=1&b=2' -H 'Content-Type: application/json' -d '{"content":"Hello"}'""",
            webhookTestCommand(url),
        )
    }
}
