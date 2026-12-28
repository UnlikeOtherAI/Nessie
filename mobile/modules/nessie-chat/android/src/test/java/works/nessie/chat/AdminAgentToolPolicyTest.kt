package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AdminAgentToolPolicyTest {
    @Test fun restoredChoicesWaitForTheToolCatalogue() {
        val noWeb = mapOf("web" to false)
        val catalog = AdminAgentToolCatalog(listOf(AdminAgentTool("web", "Web", "")), emptyList())
        assertEquals(emptyMap<String, Boolean>(), AdminAgentToolPolicy.forCreation(null, emptyMap()))
        assertEquals(null, AdminAgentToolPolicy.forCreation(null, noWeb))
        assertEquals(noWeb, AdminAgentToolPolicy.forCreation(catalog, noWeb))
    }

    @Test fun completeReviewPreservesProtectedGrantsAndAcceptsLaterToggles() {
        val web = AdminAgentTool("web", "Web", "")
        val read = web.copy(key = "read", defaultEnabled = false)
        val locked = web.copy(key = "clients_record", locked = true)
        val grant = web.copy(key = "project_creator", guarded = true)
        val catalog = AdminAgentToolCatalog(listOf(web, read, locked, grant), emptyList())
        val changes = catalog.review(setOf("read"), emptyMap(), emptyMap())
        assertEquals(mapOf("read" to true, "web" to false), changes)
        assertEquals(mapOf("web" to false), catalog.review(emptySet(), emptyMap(), emptyMap()))
        assertEquals(mapOf("read" to true), catalog.review(setOf("read"), mapOf("web" to true), emptyMap()))
        assertTrue(catalog.review(setOf("unknown"), emptyMap(), emptyMap()).isEmpty())
        assertTrue(catalog.review(null, mapOf("project_creator" to false), emptyMap()).isEmpty())
        assertTrue(catalog.review(null, changes, changes).isEmpty())
    }

    @Test fun retiredEntryLeavesTheGroupAndTheNextSaveButAnEquallyNamedEntryRemains() {
        val gone = AdminAgentTool("removed", "Export", "")
        val other = gone.copy(key = "other")
        val rows = listOf(gone, other)
        val part = AdminAgentToolGroup("export", "Exports", tools = rows)
        val team = AdminAgentToolGroup("crm", "CRM", tools = rows, parts = listOf(part))
        val catalog = AdminAgentToolCatalog(emptyList(), listOf(team), rows).retireCrmTool(gone.key)
        assertEquals(listOf(other), catalog.crmTools)
        assertEquals(catalog.crmTools, catalog.groups.single().tools)
        assertEquals(catalog.crmTools, catalog.groups.single().parts?.single()?.tools)
        assertTrue(catalog.retireCrmTool(other.key).groups.isEmpty())
    }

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
