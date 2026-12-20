package works.nessie.chat

import java.net.URLDecoder
import java.util.*
import org.junit.Assert.*
import org.junit.Test

class MessageLinkTest {
    private val room = UUID.randomUUID().toString()
    private val thread = UUID.randomUUID().toString()
    private val root = UUID.randomUUID().toString()
    private val id = UUID.randomUUID().toString()
    private fun link(entry: String, message: String = id) =
        messageLink(entry, "a+b", "team", room, thread, root, message)

    @Test fun preservesReplyAndTeamThroughLogin() {
        val url = requireNotNull(link("https://test.example/app/login?old=1#fragment"))
        assertEquals("https://test.example/app/login?org=a+b&team=team&chat=/channels/$room/threads/$thread/replies/$root?message=$id",
            URLDecoder.decode(url, "UTF-8"))
        assertNull(link("https://someone@test.example/login"))
        assertNull(link("https://test.example/elsewhere"))
        assertNull(link("https://test.example/login", "wrong"))
    }

    @Test fun alignsGroupsWithLocalMidnightInsteadOfUtc() {
        val zone = TimeZone.getTimeZone("Asia/Tokyo")
        fun local(raw: String) = transcriptDay(requireNotNull(parseTime(raw)), Locale.JAPAN, zone)
        assertNotEquals(local("2026-12-17T14:59:00Z"), local("2026-12-17T15:01:00Z"))
        assertEquals(local("2026-12-17T23:59:00Z"), local("2026-12-18T00:01:00Z"))
    }
}
