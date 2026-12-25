package works.nessie.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RedirectScopeTest {
    private val supervised = "/api/v1/identity/people/one/supervision/conversations/two"

    @Test fun storedFilesMayBeHandedToTheFileStore() {
        listOf(
            "/api/attachments/one", "/api/v1/knowledge/pages/one/download?version=2",
            "/api/v1/knowledge/attachments/one/download", "$supervised/attachments/three",
        ).forEach { assertTrue(it, mayLeaveOrigin("download", it)) }
    }

    @Test fun everythingElseStaysOnTheApi() {
        listOf(
            "/api/v1/knowledge/attachments/one", "$supervised/messages/three/attachments",
            "$supervised/messages", "/api/auth/me",
        ).forEach { assertFalse(it, mayLeaveOrigin("download", it)) }
        assertFalse(mayLeaveOrigin("json", "/api/v1/knowledge/attachments/one/download"))
    }
}
