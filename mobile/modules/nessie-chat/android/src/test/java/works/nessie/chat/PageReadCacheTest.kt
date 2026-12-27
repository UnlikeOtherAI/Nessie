package works.nessie.chat

import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class PageReadCacheTest {
    @Before fun reset() { PageReadCache.clear() }

    /** The class Kotlin makes of the first read in a file. */
    private fun site(file: String) = "works.nessie.chat.$file\$1"

    @Test fun normalizesOwnerAcrossRevisitsWithinSameGeneration() {
        val first = PageCacheScope("gen-1", "/channels", "owner-a")
        val second = PageCacheScope("gen-1", "/channels", "owner-b")
        PageReadCache.put(first, site("ChannelsPageKt"), first.owner, "directory-v1", nowMs = 1000L)
        val hit = PageReadCache.get(second, site("ChannelsPageKt"), second.owner)
        assertNotNull(hit)
        assertEquals("directory-v1", hit?.value)
        assertTrue(PageReadCache.isFresh(second, hit, nowMs = 2500L))
        assertFalse(PageReadCache.isFresh(second, hit, nowMs = 5000L))

        val pairKey = first.owner to "/comms/tasks"
        PageReadCache.put(first, site("ClientWorkPageKt"), pairKey, "tasks-v1", nowMs = 1000L)
        val tasks = PageReadCache.get(second, site("ClientWorkPageKt"), second.owner to "/comms/tasks")
        assertEquals("tasks-v1", tasks?.value)
    }

    @Test fun isolatesGenerationsAndInvalidatesOnMutationAndRetirement() {
        val teamA = PageCacheScope("gen-a", "/projects", "owner-1")
        val teamB = PageCacheScope("gen-b", "/projects", "owner-2")
        PageReadCache.put(teamA, site("ProjectsKt"), "list", "team-a-projects", nowMs = 1000L)
        PageReadCache.put(teamB, site("ProjectsKt"), "list", "team-b-projects", nowMs = 1000L)

        assertEquals("team-a-projects", PageReadCache.get(teamA, site("ProjectsKt"), "list")?.value)
        assertEquals("team-b-projects", PageReadCache.get(teamB, site("ProjectsKt"), "list")?.value)

        PageReadCache.noteMutation("gen-a", nowMs = 1500L)
        val entryA = PageReadCache.get(teamA, site("ProjectsKt"), "list")
        val entryB = PageReadCache.get(teamB, site("ProjectsKt"), "list")
        assertFalse(PageReadCache.isFresh(teamA, entryA, nowMs = 2000L))
        assertTrue(PageReadCache.isFresh(teamB, entryB, nowMs = 2000L))

        PageReadCache.retire("gen-a")
        assertNull(PageReadCache.get(teamA, site("ProjectsKt"), "list"))
        assertNotNull(PageReadCache.get(teamB, site("ProjectsKt"), "list"))
    }

    @Test fun excludesFinanceRoutesAndFinanceCallSites() {
        val finance = PageCacheScope("gen-1", "/finance/live", "owner-1")
        val adminFinance = PageCacheScope("gen-1", "/admin/finance?section=issuer", "owner-1")
        val record = PageCacheScope("gen-1", "/comms/records/123", "owner-1")
        PageReadCache.put(finance, site("FinanceHomeKt"), "home", "secret", nowMs = 1000L)
        PageReadCache.put(adminFinance, site("FinancePageKt"), "issuer", "secret", nowMs = 1000L)
        PageReadCache.put(record, site("RecordFinanceKt"), "balances", "secret", nowMs = 1000L)

        assertNull(PageReadCache.get(finance, site("FinanceHomeKt"), "home"))
        assertNull(PageReadCache.get(adminFinance, site("FinancePageKt"), "issuer"))
        assertNull(PageReadCache.get(record, site("RecordFinanceKt"), "balances"))
    }

    @Test fun keepsNothingUnderANameTheBuildMadeUp() {
        val scope = PageCacheScope("gen-1", "/channels/room", "owner-1")
        // R8 gives several reads one class of its own: the list of one would be handed out as the record of another.
        PageReadCache.put(scope, "o.Qg4", scope.owner, listOf("directory"), nowMs = 1000L)
        assertNull(PageReadCache.get(scope, "o.Qg4", scope.owner))
    }

    @Test fun trimMemoryDropsCachedEntriesWithoutClearingMutations() {
        val scope = PageCacheScope("gen-1", "/channels", "owner-1")
        PageReadCache.put(scope, site("ChannelsPageKt"), "list", "cached", nowMs = 1000L)
        PageReadCache.noteMutation("gen-1", nowMs = 1500L)
        PageReadCache.trimMemory()
        assertNull(PageReadCache.get(scope, site("ChannelsPageKt"), "list"))
        PageReadCache.put(scope, site("ChannelsPageKt"), "list", "older", nowMs = 1200L)
        val older = PageReadCache.get(scope, site("ChannelsPageKt"), "list")
        assertFalse(PageReadCache.isFresh(scope, older, nowMs = 2000L))
    }
}
