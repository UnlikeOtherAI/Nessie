package works.nessie.session

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import kotlin.concurrent.thread

class SessionWireTest {
    private val original = AccountSlot.original
    private val second = slot("00000000000000ab")

    @Test fun credentialsTravelOnlyOverHttpsOrToThisMachine() {
        val refused =
            listOf("http://api.test", "https://a:b@api.test", "https://api.test/x", "https://api.test?x=1", "")
        for (bad in refused) {
            assertEquals("INVALID_ORIGIN",
                assertThrows(SessionFailure::class.java) { SessionOrigins(bad, "https://app.test") }.code)
        }
        for (good in listOf("https://api.test", "https://api.test/", "http://localhost:1", "http://127.0.0.1:1")) {
            SessionOrigins(good, "https://app.test")
        }
    }

    @Test fun slotsAreSixteenHexDigits() {
        for (bad in listOf("", "00000000000000AB", "00000000000000a", "0000000000000000a", "..", "last")) {
            assertNull(AccountSlot.named(bad))
        }
        val minted = AccountSlot.minted()
        assertEquals(minted, AccountSlot.fromKey(minted.key))
        assertEquals(original, AccountSlot.fromKey("original"))
    }

    @Test fun theLastWordOnACookieCounts() {
        val expires = "Expires=Wed, 21 Oct 2026 07:28:00 GMT"
        fun change(slot: AccountSlot, vararg headers: String) = CredentialChange.of(slot, headers.toList())
        val both = arrayOf("nessie_refresh=one; $expires", "${second.cookie}=two; Path=/")
        assertEquals("one", (change(original, *both) as CredentialChange.Replaced).credential)
        assertEquals("two", (change(second, *both) as CredentialChange.Replaced).credential)
        assertNull(change(slot("00000000000000cd"), *both))
        assertEquals(CredentialChange.Cleared, change(original, "nessie_refresh=one", "nessie_refresh=; Path=/"))
        assertEquals(CredentialChange.Cleared, change(original, "nessie_refresh=gone; Max-Age=0"))
    }

    @Test fun theTransportKeepsNoCookieAndFollowsNoRedirect() {
        ServerSocket(0, 10, InetAddress.getByName("127.0.0.1")).use { server ->
            val heard = mutableListOf<List<String>>()
            val worker = thread {
                repeat(4) { turn ->
                    server.accept().use { socket ->
                        val reader = socket.getInputStream().bufferedReader()
                        heard.add(generateSequence(reader::readLine).takeWhile { it.isNotEmpty() }.toList())
                        // The body is always "{}". Closing on unread bytes would drop the answer.
                        repeat(2) { reader.read() }
                        val answer = when (turn) {
                            0, 1 -> "HTTP/1.1 200 OK\r\nSet-Cookie: ${second.cookie}=next; HttpOnly\r\n"
                            2 -> "HTTP/1.1 302 Found\r\nLocation: /followed\r\n"
                            else -> null
                        }
                        if (answer != null) socket.getOutputStream()
                            .write("${answer}Content-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                    }
                }
            }
            val origins = SessionOrigins("http://127.0.0.1:${server.localPort}", "https://app.test")
            val transport = OkHttpSessionTransport()
            fun send(path: String) = transport.send(
                SessionCall("POST", path, JSONObject()).request(origins, second, mapOf(second to "sent")))
            repeat(2) {
                assertEquals("next", (CredentialChange.of(second, send("/cookies").setCookie)
                    as CredentialChange.Replaced).credential)
            }
            assertEquals(302, send("/redirect").status)
            assertTrue(assertThrows(TransportFailure::class.java) { send("/hang-up") }.sent)
            worker.join()
            assertEquals(4, heard.size)
            for (lines in heard) {
                assertEquals(listOf("Cookie: ${second.cookie}=sent"), lines.filter { it.startsWith("Cookie:") })
                assertTrue("x-nessie-account-slot: ${second.name}" in lines)
            }
        }
        val nowhere = SessionOrigins("http://127.0.0.1:1", "https://app.test")
        assertFalse(assertThrows(TransportFailure::class.java) {
            OkHttpSessionTransport().send(SessionCall("POST", "/", JSONObject()).request(nowhere, null, emptyMap()))
        }.sent)
    }
}
