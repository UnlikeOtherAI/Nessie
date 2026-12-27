package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AdminAgentToolPolicyTest {
    @Test fun liveGrantsOverrideSavedFlagsUntilTheOwnerMakesAnotherChoice() {
        val stale = AdminAgentTool(
            "archive", "Archive", "", builtIn = false, defaultEnabled = false, allowMode = true,
            crm = AdminAgentTool.Crm(explicit = true, stale = true, instance = "team"),
        )
        val current = stale.copy(
            key = "export", defaultEnabled = true, locked = true, crm = stale.crm?.copy(stale = false),
        )
        val ordinary = AdminAgentTool(
            "read", "Read", "", builtIn = false, defaultEnabled = false,
            crm = AdminAgentTool.Crm(explicit = false, stale = false, instance = "team"),
        )
        val web = AdminAgentTool("web", "Web", "")
        val catalog = AdminAgentToolCatalog(listOf(web), emptyList(), listOf(stale, current, ordinary))
        val raw = mapOf("archive" to true, "export" to false, "read" to true, "web" to false)
        val opened = catalog.openingPolicy(raw)
        assertFalse(AdminAgentToolPolicy.isOn(stale, opened))
        assertTrue(AdminAgentToolPolicy.canMove(stale, opened))
        assertTrue(AdminAgentToolPolicy.isOn(current, opened))
        assertFalse(AdminAgentToolPolicy.canMove(current, opened))
        val renewed = opened + ("archive" to true)
        assertTrue(AdminAgentToolPolicy.isOn(stale, renewed))
        assertEquals(mapOf("web" to false, "read" to false), AdminAgentToolPolicy.build(catalog.ordinary, renewed))
        assertEquals(opened, catalog.openingPolicy(renewed))
    }
}
