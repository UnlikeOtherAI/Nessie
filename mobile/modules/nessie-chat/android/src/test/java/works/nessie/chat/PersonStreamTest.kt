package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PersonStreamTest {
    private val stream = "/api/v1/messaging/events/stream"

    private fun frame(name: String, data: String) =
        pageEvent(stream, name, "7", """{"type":"event","event":"$name","ts":"2026-12-24T10:00:00Z","data":$data}""")

    @Test fun aTicketIsRecognisedInsideTheMessageTheStreamSends() {
        val event = frame("task.activity", """{"taskId":"ticket","projectId":"project","changes":["comments"]}""")
        assertEquals("7", event.cursor)
        assertEquals(TicketLiveFrame.Parts(setOf("comments")), ticketLiveFrame(event, "ticket", "project"))
        assertEquals(TicketLiveFrame.Other, ticketLiveFrame(event, "another", "project"))
    }

    @Test fun aFrameWithoutAMessageKeepsItsOwnData() {
        val gap = """{"reason":"replay_truncated"}"""
        assertEquals(gap, pageEvent(stream, "realtime.gap", "", gap).data)
        assertEquals("{}", pageEvent(stream, "connected", "", "{}").data)
        assertEquals("not json", pageEvent(stream, "task.updated", "", "not json").data)
    }

    @Test fun aThreadsStreamIsReadAsItComes() {
        val data = """{"runId":"run","data":{"kept":true}}"""
        assertEquals(data, pageEvent("/api/v1/messaging/threads/one/stream", "stream.delta", "3", data).data)
    }

    @Test fun aDashboardOnScreenIsSubscribedAndNoOther() {
        val route = PageRoute("owner", "/projects/one/dashboards/two", "team", "user", "org", 1)
        assertEquals(3, inboxScopes(route).length())
        val scopes = inboxScopes(route, "two")
        assertEquals(4, scopes.length())
        assertEquals("dashboard", scopes.getJSONObject(3).getString("kind"))
        assertEquals("two", scopes.getJSONObject(3).getString("dashboardId"))
        assertTrue((0..2).none { scopes.getJSONObject(it).has("dashboardId") })
    }
}
