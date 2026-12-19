package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class ChatSecretScanTest {
    @Test fun protectEveryMatchButKeepOnlyTheFirstForTheVault() {
        val value = "fixture".repeat(3)
        val other = "ghp_" + "q".repeat(34)
        val text = "🎨 password=\"$value\"\n$other"
        val held = requireNotNull(ChatSecretScan.capture(text))
        assertEquals(value, held.value)
        assertFalse(held.mask.contains(value))
        assertFalse(held.replacement.contains(value))
        assertFalse(held.replacement.contains(other))
        assertTrue(held.replacement.startsWith("🎨 password=\""))
        assertNull(ChatSecretScan.capture(held.replacement))
        assertFalse(held.toString().contains(value))
    }

    @Test fun authorizationDoesNotSendItsHeaderToTheVault() {
        val value = "test".repeat(7)
        val held = requireNotNull(ChatSecretScan.capture("Authorization: Bearer $value"))
        assertEquals(value, held.value)
        assertNull(ChatSecretScan.capture(held.replacement))
        assertTrue(held.replacement.startsWith("Authorization: Bearer "))
    }

    @Test fun providerPrefixCannotLeakTheValue() {
        val body = "z".repeat(32)
        val held = requireNotNull(ChatSecretScan.capture("sk-ant-" + body))
        assertEquals("ANTHROPIC_API_KEY", held.name)
        assertFalse(held.mask.contains("z"))
        assertFalse(safeChatDraft(held.value).contains("z"))
    }

    @Test fun identifiersAndLinksRemainUsable() {
        val ref = "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789"
        assertNotNull(ChatSecretScan.capture(ref))
        assertNull(ChatSecretScan.capture("https://example.invalid/path/$ref"))
        assertNotNull(ChatSecretScan.capture("https://example.invalid/path?q=$ref"))
        assertNull(ChatSecretScan.capture("traceId: $ref"))
        assertNull(ChatSecretScan.capture("req_$ref"))
        assertNull(ChatSecretScan.capture("0123456789abcdef".repeat(2) + "01234567"))
    }
}
