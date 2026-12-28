package works.nessie.chat

import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PageOriginTest {
    private val api = "https://api.example.test"
    private val thread = "$api/api/v1/comms/mail/accounts/gmail/account/threads/t1"
    private val route = PageRoute("owner", "/mail", "team", "user", "org", 1, origin = api)

    @Test fun markingMailReadUsesTheAppOriginAndStillGoesToTheApi() {
        val mail = route.copy(adminOrigin = "https://app.example.test/")
        val read = mail.pageRequest(thread.toHttpUrl(), "GET").build()
        assertNull(read.header("Origin"))
        val target = "$thread/read".toHttpUrl()
        val write = mail.pageRequest(target, "POST")
            .post(pageJsonBody("POST", target.encodedPath, """{"messageIds":["m1"]}""")).build()
        assertEquals(target, write.url)
        assertEquals("https://app.example.test", write.header("Origin"))
    }

    @Test fun aSingleOriginPageKeepsItsOwnOrigin() {
        val write = route.pageRequest("$thread/read".toHttpUrl(), "POST").build()
        assertEquals(api, write.header("Origin"))
    }
}
