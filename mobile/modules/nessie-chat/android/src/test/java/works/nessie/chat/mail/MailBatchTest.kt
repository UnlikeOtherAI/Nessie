package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class MailBatchTest {
    private val first = AndroidMailAccount("mailbox", "a")
    private val second = AndroidMailAccount("gmail", "b")
    private val unread = MailFlags(unread = true, flagged = false)
    private val read = MailFlags(unread = false, flagged = true)

    @Test fun changingPagesKeepsOtherSelectionsAndRefreshesVisibleFlags() {
        val batch = MailBatch()
        val a = MailSelectionId(first, "inbox", "1")
        val b = MailSelectionId(second, null, "1")
        val c = MailSelectionId(first, "inbox", "2")
        batch.editing = true
        batch.selected = mapOf(a to unread)
        batch.selected = batch.refreshed(mapOf(b to read)) + (b to read)
        assertEquals(mapOf(a to read, b to read), batch.refreshed(mapOf(a to read, c to unread)))
        batch.restrictTo(setOf(first))
        assertEquals(mapOf(a to unread), batch.selected)
        batch.clear()
        assertFalse(batch.editing)
        assertTrue(batch.selected.isEmpty())
    }

    @Test fun selectAllIncludesVisitedPagesAndKeepsOnlyUnconfirmedChangesSelected() {
        val a = MailSelectionId(first, "inbox", "1")
        val b = MailSelectionId(first, "inbox", "2")
        val c = MailSelectionId(second, null, "1")
        val batch = MailBatch()
        batch.loaded(null, mapOf(a to unread, c to read))
        batch.loaded("next", mapOf(b to read))
        batch.editing = true
        batch.selectAll()
        assertEquals(setOf(a, b, c), batch.selected.keys)
        batch.confirmed(setOf(a), "archive")
        assertEquals(setOf(b, c), batch.selected.keys)
        batch.remove(second)
        batch.clear()
        batch.selectAll()
        assertEquals(mapOf(b to read), batch.selected)
        batch.loaded("next", mapOf(b to unread))
        batch.selectAll()
        assertEquals(mapOf(b to unread), batch.selected)
        batch.reset()
        batch.selectAll()
        assertTrue(batch.selected.isEmpty())
    }

    @Test fun selectionsAreSeparatedByAccountAndFolderWithinTheRequestLimit() {
        val ids = (1..101).map { MailSelectionId(first, "a", it.toString()) }.toSet() +
            MailSelectionId(first, "b", "1") + MailSelectionId(second, "a", "1")
        val groups = mailBatches(ids)
        assertEquals(listOf(100, 1, 1, 1), groups.map { it.size })
        assertEquals(ids, groups.flatten().toSet())
        assertTrue(groups.all { group -> group.all { it.account == group.first().account && it.folder == group.first().folder } })
    }
}
