package works.nessie.chat

import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class PageReadCacheTest {
    @Before fun reset() { PageReadCache.clear() }

    @Test fun normalizesOwnerAcrossRevisitsWithinSameGeneration() {
        val first = PageCacheScope("gen-1", "/channels", "owner-a")
        val second = PageCacheScope("gen-1", "/channels", "owner-b")
        PageReadCache.put(first, "ChannelsPageKt\$1", first.owner, "directory-v1", nowMs = 1000L)
        val hit = PageReadCache.get(second, "ChannelsPageKt\$1", second.owner)
        assertNotNull(hit)
        assertEquals("directory-v1", hit?.value)
        assertTrue(PageReadCache.isFresh(second, hit, nowMs = 2500L))
        assertFalse(PageReadCache.isFresh(second, hit, nowMs = 5000L))

        val pairKey = first.owner to "/comms/tasks"
        PageReadCache.put(first, "ClientWorkPageKt\$1", pairKey, "tasks-v1", nowMs = 1000L)
        assertEquals("tasks-v1", PageReadCache.get(second, "ClientWorkPageKt\$1", second.owner to "/comms/tasks")?.value)
    }

    @Test fun isolatesGenerationsAndInvalidatesOnMutationAndRetirement() {
        val teamA = PageCacheScope("gen-a", "/projects", "owner-1")
        val teamB = PageCacheScope("gen-b", "/projects", "owner-2")
        PageReadCache.put(teamA, "ProjectsKt\$1", "list", "team-a-projects", nowMs = 1000L)
        PageReadCache.put(teamB, "ProjectsKt\$1", "list", "team-b-projects", nowMs = 1000L)

        assertEquals("team-a-projects", PageReadCache.get(teamA, "ProjectsKt\$1", "list")?.value)
        assertEquals("team-b-projects", PageReadCache.get(teamB, "ProjectsKt\$1", "list")?.value)

        PageReadCache.noteMutation("gen-a", nowMs = 1500L)
        val entryA = PageReadCache.get(teamA, "ProjectsKt\$1", "list")
        val entryB = PageReadCache.get(teamB, "ProjectsKt\$1", "list")
        assertFalse(PageReadCache.isFresh(teamA, entryA, nowMs = 2000L))
        assertTrue(PageReadCache.isFresh(teamB, entryB, nowMs = 2000L))

        PageReadCache.retire("gen-a")
        assertNull(PageReadCache.get(teamA, "ProjectsKt\$1", "list"))
        assertNotNull(PageReadCache.get(teamB, "ProjectsKt\$1", "list"))
    }

    @Test fun excludesFinanceRoutesAndFinanceCallSites() {
        val finance = PageCacheScope("gen-1", "/finance/live", "owner-1")
        val adminFinance = PageCacheScope("gen-1", "/admin/finance?section=issuer", "owner-1")
        val record = PageCacheScope("gen-1", "/comms/records/123", "owner-1")
        PageReadCache.put(finance, "FinanceHomeKt\$1", "home", "secret", nowMs = 1000L)
        PageReadCache.put(adminFinance, "FinancePageKt\$1", "issuer", "secret", nowMs = 1000L)
        PageReadCache.put(record, "RecordFinanceKt\$1", "balances", "secret", nowMs = 1000L)

        assertNull(PageReadCache.get(finance, "FinanceHomeKt\$1", "home"))
        assertNull(PageReadCache.get(adminFinance, "FinancePageKt\$1", "issuer"))
        assertNull(PageReadCache.get(record, "RecordFinanceKt\$1", "balances"))
    }

    @Test fun trimMemoryDropsCachedEntriesWithoutClearingMutations() {
        val scope = PageCacheScope("gen-1", "/channels", "owner-1")
        PageReadCache.put(scope, "ChannelsPageKt\$1", "list", "cached", nowMs = 1000L)
        PageReadCache.noteMutation("gen-1", nowMs = 1500L)
        PageReadCache.trimMemory()
        assertNull(PageReadCache.get(scope, "ChannelsPageKt\$1", "list"))
        PageReadCache.put(scope, "ChannelsPageKt\$1", "list", "older", nowMs = 1200L)
        assertFalse(PageReadCache.isFresh(scope, PageReadCache.get(scope, "ChannelsPageKt\$1", "list"), nowMs = 2000L))
    }
}
