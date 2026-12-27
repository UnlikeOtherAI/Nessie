package works.nessie.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AdminAgentModelContextTest {
    @Test fun waitOnlyForAMissingWindowTheOwnerCanEnter() {
        val key = AdminAgentModelKey(model = "small", provider = "local/ollama", host = "computer", digest = "build")
        val local = AdminAgentOption(key, "Small", "Local Ollama", source = "local")
        assertTrue(local.requiresContextEntry)
        val entered = local.copy(context = 8192, contextSource = "entered")
        assertTrue(entered.needsContext)
        assertFalse(entered.requiresContextEntry)
        assertFalse(local.copy(contextSource = "reported", context = 8192).needsContext)
        assertFalse(local.copy(cli = "codex").requiresContextEntry)
        assertFalse(local.copy(source = "personal_plan").requiresContextEntry)
        assertFalse(local.copy(key = key.copy(host = "")).requiresContextEntry)
    }
}
