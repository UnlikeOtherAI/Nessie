package works.nessie.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidSessionStartTest {
    @Test fun restoredTabsCannotBypassTheFreshSectionPolicy() {
        val limited = AndroidSessionStart.Session("https://test.invalid", emptyMap(), setOf("dev"))
        assertTrue(limited.permits("/channels/inbox", "channels"))
        assertTrue(limited.permits("/dev/work?view=done", "dev"))
        assertFalse(limited.permits("/comms", "comms"))
        assertFalse(limited.permits("/compose/clients-contacts", "comms"))
        assertFalse(limited.permits("/compose/clients-list", "channels"))
        assertTrue(limited.permits("/compose/channel?projectId=p", "channels"))
        assertTrue(limited.permits("/account-menu", "channels"))
        assertFalse(limited.permits("/account-menu?team=other", "channels"))
        assertTrue(AndroidSessionStart.isSheet("/account-menu"))
        assertFalse(AndroidSessionStart.isSheet("/channels/new"))
        assertFalse(limited.permits("/calendar", "comms"))
        assertFalse(limited.permits("/mail", "channels"))
        assertFalse(limited.permits("/comms/tasks", "dev"))
        val standard = AndroidSessionStart.Session("https://test.invalid", emptyMap(), null)
        assertTrue(standard.permits("/calendar", "comms"))
        assertTrue(standard.permits("/compose/clients-contacts", "comms"))
        assertFalse(standard.permits("/compose/unknown", "channels"))
        assertTrue(standard.permits("/dev", "dev"))
        assertTrue(standard.permits("/projects", "projects"))
        assertTrue(standard.permits("/projects/directory", "projects"))
        assertTrue(standard.permits("/knowledge-base/latest", "projects"))
        assertFalse(limited.permits("/projects", "projects"))
        assertFalse(standard.permits("/admin", "admin"))
    }

    @Test fun refreshMayOmitTheSlotButCannotChangeAccounts() {
        val requested = "0011223344556677"
        assertTrue(AndroidSessionStart.matchesSlot(requested, false, null))
        assertTrue(AndroidSessionStart.matchesSlot(requested, true, requested))
        assertTrue(AndroidSessionStart.matchesSlot("", true, null))
        assertTrue(AndroidSessionStart.matchesSlot("", false, null))
        assertFalse(AndroidSessionStart.matchesSlot(requested, true, null))
        assertFalse(AndroidSessionStart.matchesSlot("", true, requested))
        assertFalse(AndroidSessionStart.matchesSlot(requested, true, "ffeeddccbbaa9988"))
        assertFalse(AndroidSessionStart.matchesSlot(requested, true, 123))
    }
}
